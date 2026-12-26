import AppKit
import WebKit

// Run with "swift tools/globe-check.swift output.png" and tools/serve.py on :8786.
// A throwaway WKWebView for the actual Mac ImageBitmap/WebGL upload path.
guard CommandLine.arguments.count == 2 else {
    print("Usage: swift tools/globe-check.swift OUTPUT.png")
    exit(2)
}
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let size = NSRect(x: 10, y: 40, width: 680, height: 673)
let window = NSWindow(contentRect: size, styleMask: .borderless, backing: .buffered, defer: false)
let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
let web = WKWebView(frame: size, configuration: config)
window.contentView = web
window.ignoresMouseEvents = true
window.orderFront(nil)
let target = URL(fileURLWithPath: CommandLine.arguments[1])
let url = URL(string:"http://127.0.0.1:8786/?lang=zh&case=pacific")!
web.load(URLRequest(url: url))
Task { @MainActor in
    do {
        for _ in 0..<160 {
            try await Task.sleep(for: .milliseconds(90))
            if let ready = try? await web.evaluateJavaScript("!!document.querySelector('#map[data-ready]')") as? Bool, ready { break }
        }
        let probe = """
        const $=s=>document.querySelector(s);
        if(!$('#home').open){
          $('#pause').click();
          $('#open-home').click();
        }
        for(let i=0;i<100&&!$('#home-projection').dataset.cloudSeed;i++)
          await new Promise(r=>setTimeout(r,80));
        const gl=$('#home-projection').getContext('webgl2');
        if(!gl)throw new Error('No WebGL');
        gl.activeTexture(gl.TEXTURE2);
        const tex=gl.getParameter(gl.TEXTURE_BINDING_2D);
        gl.activeTexture(gl.TEXTURE1);
        const fb=gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0);
        const data=new Uint8Array(512*384*4);
        gl.readPixels(0,0,512,384,gl.RGBA,gl.UNSIGNED_BYTE,data);
        gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.deleteFramebuffer(fb);
        let invalid=0, translucent=0;
        for(let i=0;i<data.length;i+=4){
          const a=data[i+3];
          if(a>0&&a<255)translucent++;
          if(data[i]>a+1||data[i+1]>a+1||data[i+2]>a+1)invalid++;
        }
        return {viewport:[innerWidth,innerHeight],...$('#home-projection').dataset,translucent,invalid,error:gl.getError()};
        """
        guard let info = try await web.callAsyncJavaScript(probe, arguments: [:], in: nil, contentWorld: .page) as? [String:Any] else { exit(1) }
        print(info)
        try await Task.sleep(for: .milliseconds(1500))
        let snapshot = try await web.takeSnapshot(configuration: nil)
        guard let data = snapshot.tiffRepresentation,
              let png = NSBitmapImageRep(data:data)?.representation(using:.png,properties:[:]) else { exit(1) }
        try png.write(to: target, options:.withoutOverwriting)
        guard info["cloudSeed"] as? String == "117",
              info["invalid"] as? Int == 0, info["error"] as? Int == 0,
              (info["translucent"] as? Int ?? 0) > 1000 else { exit(1) }
        exit(0)
    }catch {print(error);exit(1)}
}
app.run()
