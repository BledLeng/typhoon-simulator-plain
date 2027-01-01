import Foundation
import WebKit

// Each slot is assembled in a temporary directory and becomes visible only
// after both metadata and the full compressed simulation have been written.
final class SaveStore: NSObject, WKScriptMessageHandlerWithReply {
    private let root: URL
    private let queue = DispatchQueue(label: "Circling.checkpoints", qos: .userInitiated)
    private let fm = FileManager.default
    private let chunk = 768 * 1024
    // One slot may contain both live and recently retired cloud archives.
    // Keep a bound, with room for the extra visible-only replay tier.
    private let limit = 256 * 1024 * 1024
    private var pending: UUID?

    init(testing: Bool) {
        root = testing
            ? URL.temporaryDirectory.appending(path: UUID().uuidString)
            : URL.applicationSupportDirectory.appending(path: "com.bledleng.circling.atlas/Saves")
        super.init()
    }

    @MainActor
    func userContentController(_ controller: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, origin.host == "127.0.0.1",
              origin.protocol == "http", origin.port == message.webView?.url?.port,
              let request = message.body as? [String:Any], let op = request["op"] as? String else {
            replyHandler(nil,"Invalid save request");return
        }
        let id = UUID(uuidString: request["id"] as? String ?? "")
        let value = request["part"] as? String ?? request["info"] as? String ?? ""
        let offset = request["offset"] as? Int ?? -1
        queue.async { [self] in
            do {
                let result = try handle(op, id: id, value: value, offset: offset)
                DispatchQueue.main.async { replyHandler(result,nil) }
            } catch {
                DispatchQueue.main.async { replyHandler(nil,error.localizedDescription) }
            }
        }
    }

    private func handle(_ op: String, id: UUID?, value: String, offset: Int) throws -> String {
        let invalid = CocoaError(.fileReadCorruptFile)
        try fm.createDirectory(at: root, withIntermediateDirectories: true)
        if op == "list" {
            let dirs = try fm.contentsOfDirectory(at: root, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)
            let entries = dirs.compactMap { dir -> String? in
                guard UUID(uuidString: dir.lastPathComponent) != nil else { return nil }
                return try? String(contentsOf: dir.appending(path:"info.json"),encoding:.utf8)
            }
            return "[" + entries.joined(separator:",") + "]"
        }
        guard let id else { throw invalid }
        let slot = root.appending(path:id.uuidString)
        let partial = root.appending(path:"." + id.uuidString)
        let file = partial.appending(path:"world.gz")
        switch op {
        case "begin":
            guard pending == nil else { throw invalid }
            try fm.createDirectory(at: partial, withIntermediateDirectories:false)
            pending = id
        case "append" where pending == id:
            guard let bytes = Data(base64Encoded:value), bytes.count <= chunk else { throw invalid }
            if !fm.fileExists(atPath:file.path) { try bytes.write(to:file) }
            else {
                let out = try FileHandle(forWritingTo:file)
                defer { try? out.close() }
                guard try out.seekToEnd() + UInt64(bytes.count) <= UInt64(limit) else { throw invalid }
                try out.write(contentsOf:bytes)
            }
        case "commit" where pending == id:
            let data = Data(value.utf8)
            let info = try JSONSerialization.jsonObject(with:data) as? [String:Any]
            let size = try file.resourceValues(forKeys:[.fileSizeKey]).fileSize
            guard data.count < 4096, UUID(uuidString:info?["id"] as? String ?? "") == id,
                  let size, size == info?["bytes"] as? Int else { throw invalid }
            try data.write(to:partial.appending(path:"info.json"))
            try fm.moveItem(at:partial,to:slot)
            pending = nil
        case "cancel" where pending == id:
            pending = nil
            try fm.removeItem(at:partial)
        case "read":
            guard offset >= 0, offset < limit, offset % chunk == 0 else { throw invalid }
            let input = try FileHandle(forReadingFrom:slot.appending(path:"world.gz"))
            defer { try? input.close() }
            try input.seek(toOffset:UInt64(offset))
            guard let bytes = try input.read(upToCount:chunk) else { throw invalid }
            return bytes.base64EncodedString()
        case "remove":
            try fm.removeItem(at:slot)
        default:
            throw invalid
        }
        return "ok"
    }
}
