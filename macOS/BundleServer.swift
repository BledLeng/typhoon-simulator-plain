import Foundation
import Network

// Serve bundled modules, WASM and workers from an isolated loopback origin.
// No file:// exceptions, writable roots, external servers or fixed ports.
final class BundleServer: @unchecked Sendable {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "Circling.assets", qos: .userInitiated)
    private let files: [String: URL]
    private static let types = [
        "wav": "audio/wav", "webp": "image/webp", "tmod": "application/json",
        "js": "text/javascript", "wasm": "application/wasm", "html": "text/html; charset=utf-8",
        "css": "text/css", "png": "image/png", "svg": "image/svg+xml", "json": "application/json",
        "geojson": "application/geo+json", "i16": "application/octet-stream",
        "webmanifest": "application/manifest+json", "md": "text/plain; charset=utf-8"
    ]

    init(root: URL) throws {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: parameters)
        var assets = [String:URL]()
        let fm = FileManager.default
        for folder in ["", "data"] {
            let directory = root.appendingPathComponent(folder)
            for url in try fm.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.isRegularFileKey,.isSymbolicLinkKey]) {
                let info = try url.resourceValues(forKeys: [.isRegularFileKey,.isSymbolicLinkKey])
                guard info.isRegularFile == true, info.isSymbolicLink != true, Self.types[url.pathExtension] != nil else { continue }
                assets[(folder.isEmpty ? "/" : "/data/") + url.lastPathComponent] = url
            }
        }
        guard let home = assets["/index.html"] else { throw CocoaError(.fileNoSuchFile) }
        assets["/"] = home
        files = assets
    }

    func start(_ result: @escaping @Sendable (Result<URL,Error>) -> Void) {
        listener.stateUpdateHandler = { [weak self] state in
            switch state {
            case .ready:
                if let port = self?.listener.port,
                   let url = URL(string: "http://127.0.0.1:\(port.rawValue)/") { result(.success(url)) }
            case .failed(let error): result(.failure(error))
            default: break
            }
        }
        listener.newConnectionHandler = { [weak self] connection in
            guard let self else { connection.cancel(); return }
            connection.start(queue: queue)
            receive(connection, Data())
            queue.asyncAfter(deadline: .now()+10) { [weak connection] in connection?.cancel() }
        }
        listener.start(queue: queue)
    }

    func stop() { listener.cancel() }

    private func receive(_ c: NWConnection, _ prefix: Data) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] data, _, done, error in
            guard let self, let data, error == nil, prefix.count+data.count <= 16384 else { c.cancel(); return }
            let buffer = prefix + data
            guard buffer.range(of: Data("\r\n\r\n".utf8)) != nil else {
                if done { c.cancel() } else { receive(c, buffer) }
                return
            }
            let lines = String(decoding:buffer,as:UTF8.self).components(separatedBy:"\r\n")
            let request = lines[0].split(separator:" ")
            guard request.count == 3, request[0] == "GET",
                  let port = listener.port,
                  lines.contains(where: { $0.lowercased() == "host: 127.0.0.1:\(port.rawValue)" }),
                  let path = request[1].split(separator:"?").first,
                  let url = files[String(path)], let mime = Self.types[url.pathExtension],
                  let body = try? Data(contentsOf:url, options:.mappedIfSafe) else {
                send(c, "404 Not Found", "text/plain", Data())
                return
            }
            send(c,"200 OK",mime,body)
        }
    }

    private func send(_ c: NWConnection, _ status: String, _ mime: String, _ body: Data) {
        let head = ["HTTP/1.1 "+status,"Content-Type: "+mime,"Content-Length: \(body.count)",
                    "Connection: close","Cache-Control: private, max-age=3600","X-Content-Type-Options: nosniff",
                    "Cross-Origin-Opener-Policy: same-origin","Cross-Origin-Embedder-Policy: require-corp",
                    "Cross-Origin-Resource-Policy: same-origin","X-Frame-Options: DENY","",""].joined(separator:"\r\n")
        c.send(content: Data(head.utf8) + body, completion: .contentProcessed { _ in c.cancel() })
    }
}
