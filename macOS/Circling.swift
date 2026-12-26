import SwiftUI
import WebKit
import UniformTypeIdentifiers

@main
struct CirclingApp: App {
    @StateObject private var session = MapSession()
    var body: some Scene {
        Window("Circling", id: "atlas") {
            Group {
                if let problem = session.error {
                    VStack(spacing: 14) {
                        Text(problem).textSelection(.enabled)
                        Button("Retry") { session.start() }
                    }.padding()
                } else {
                    MapView(web: session.web)
                }
            }
            .frame(minWidth: 680, minHeight: 510)
            .onAppear { session.start() }
            .onDisappear { session.stop() }
        }
        .defaultSize(width: 1260, height: 800)
        .commands {
            CommandGroup(after: .importExport) {
                Button("Export Satellite Image…") { session.click("save-image") }
                    .keyboardShortcut("s", modifiers:[.command,.shift])
                    .disabled(!session.ready || !session.commands.contains("export"))
            }
            CommandMenu("Simulation") {
                Button("Main Menu…") { session.click("open-home") }
                    .disabled(!session.ready || !session.commands.contains("map"))
                Button("Play / Pause") { session.click("pause") }.keyboardShortcut("p")
                    .disabled(!session.ready || !session.commands.contains("play"))
                Group {
                    Button("Find Storm or Place…") { session.click("find") }.keyboardShortcut("k")
                    Button("Environment…") { session.click("environment-edit-toggle") }.keyboardShortcut("e")
                    Divider()
                    Button("Map Layers…") { session.click("layer-toggle") }.keyboardShortcut("l")
                    Button("Show / Hide Map Information and Wind Radii") { session.click("info-toggle") }.keyboardShortcut("r", modifiers:[.command,.shift])
                }.disabled(!session.ready || !session.commands.contains("map"))
                Group {
                    Divider()
                    Button("Zoom In") { session.click("zoom-in") }.keyboardShortcut("=")
                    Button("Zoom Out") { session.click("zoom-out") }.keyboardShortcut("-")
                    Button(session.commands.contains("map") ? "World View" : "Fit Image") {
                        session.click("reset")
                    }.keyboardShortcut("0")
                }.disabled(!session.ready || !session.commands.contains("zoom"))
            }
        }
    }
}

struct MapView: NSViewRepresentable {
    let web: WKWebView
    func makeNSView(context: Context) -> WKWebView { web }
    func updateNSView(_ view: WKWebView, context: Context) {}
}

@MainActor
final class MapSession: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler {
    @Published var error: String?
    @Published var ready = false
    @Published var commands = Set<String>()
    let web = WKWebView()
    private var server: BundleServer?
    private var base: URL?
    private let testing = CommandLine.arguments.contains("--self-test")
    private var poll: Task<Void,Never>?

    override init() {
        super.init()
        web.navigationDelegate = self
        web.uiDelegate = self
        if testing {
            web.configuration.preferences.inactiveSchedulingPolicy = .none
            let diagnostics = """
            window.addEventListener('error', e => {
                window.testError = e.message || e.target?.src || 'Resource error';
            }, true);
            window.addEventListener('unhandledrejection', e => { window.testError = String(e.reason); });
            """
            web.configuration.userContentController.addUserScript(WKUserScript(source: diagnostics, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        // WebKit isolates localStorage by the ephemeral loopback port.
        if !testing, let saved = UserDefaults.standard.data(forKey:"circlingMods") {
            let script = "if (location.hostname === '127.0.0.1') localStorage.setItem('circling:mods:1',decodeURIComponent(escape(atob('\(saved.base64EncodedString())'))))"
            web.configuration.userContentController.addUserScript(WKUserScript(source:script, injectionTime:.atDocumentStart, forMainFrameOnly:true))
        }
        web.underPageBackgroundColor = .windowBackgroundColor
        // Only changes to modal controls can affect native menu availability.
        // No polling on the render loop or tracking across map updates.
        let scope = """
        (()=>{
          const $=s=>document.querySelector(s);
          let last;
          const update=()=>{
            const actions=[];
            if($('#plate-viewer[open]'))actions.push('zoom');
            else if($('#studio[open].plates')){
              if($('#obs-play:enabled'))actions.push('play');
              if($('#save-image:enabled'))actions.push('export');
            }else if(!$('dialog[open]'))actions.push('map','play','zoom');
            const key=actions.join(' ');
            if(last!==key){
              last=key;window.webkit.messageHandlers.circling.postMessage({commands:key});
            }
          };
          const observer=new MutationObserver(update);
          observer.observe(document.body,{childList:true});
          for(const d of document.querySelectorAll('dialog'))observer.observe(d,{attributeFilter:['open']});
          observer.observe($('.studio-body'),{childList:true,subtree:true,attributeFilter:['disabled']});
          update();
        })();
        """
        web.configuration.userContentController.addUserScript(WKUserScript(source:scope, injectionTime:.atDocumentEnd, forMainFrameOnly:true))
        web.configuration.userContentController.add(self, name:"circling")
        web.configuration.userContentController.addScriptMessageHandler(SaveStore(testing: testing), contentWorld: .page, name: "saves")
    }
    func start() {
        guard server == nil else { return }
        error = nil
        do {
            guard let root = Bundle.main.resourceURL else { throw CocoaError(.fileNoSuchFile) }
            let server = try BundleServer(root:root.appendingPathComponent("Web"))
            self.server = server
            server.start { [weak self,weak server] result in
                Task { @MainActor in
                    guard let self, let server, self.server === server else { return }
                    switch result {
                    case .success(let url):
                        self.base = url
                        let language = UserDefaults.standard.string(forKey:"language") ?? "en"
                        self.web.load(URLRequest(url:url.appending(queryItems:[
                            URLQueryItem(name:"lang",value:language)
                        ])))
                    case .failure(let failure): self.fail(failure.localizedDescription)
                    }
                }
            }
            if testing {
                Task {
                    try? await Task.sleep(for:.seconds(55))
                    let diagnostic = "JSON.stringify({visibility:document.visibilityState,error:window.testError,stage:window.testStage,message:document.querySelector('.studio-notice')?.textContent})"
                    let status = try? await web.evaluateJavaScript(diagnostic)
                    fail("Self-test timeout: " + String(describing:status))
                }
            }
        } catch { fail(error.localizedDescription) }
    }
    func stop() {
        poll?.cancel()
        server?.stop()
        server = nil
        ready = false
        web.stopLoading()
    }
    func fail(_ text: String) {
        if testing { print("FAIL: "+text); exit(1) }
        stop()
        error = text
    }
    func click(_ id: String) {
        web.evaluateJavaScript("""
        (()=>{
          const key='\(id)',image=document.querySelector('#plate-viewer[open]');
          if(image)image.dispatchEvent(new CustomEvent('image-command',{detail:key}));
          else if(document.querySelector('#studio[open].plates')){
            if(key==='pause')document.getElementById('obs-play')?.click();
            if(key==='save-image')document.getElementById('save-image')?.click();
          }else if(!document.querySelector('dialog[open]'))document.getElementById(key)?.click();
        })();
        """)
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame else { return }
        if let scope = (message.body as? [String:String])?["commands"] {
            commands = Set(scope.split(separator:" ").map(String.init))
            return
        }
        guard !testing else { return }
        if let change = message.body as? [String:String],let mods = change["mods"],mods.utf8.count < 65536 {
            UserDefaults.standard.set(Data(mods.utf8),forKey:"circlingMods")
        } else if let lang = message.body as? String, ["zh","en"].contains(lang) {
            UserDefaults.standard.set(lang,forKey:"language")
        }
    }
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = false
        panel.allowedContentTypes = [UTType(filenameExtension: "tmod") ?? .data]
        panel.begin { result in completionHandler(result == .OK ? panel.urls : nil) }
    }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.begin { result in completionHandler(result == .OK ? panel.url : nil) }
    }
    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if action.shouldPerformDownload, url.scheme == "blob", action.sourceFrame.isMainFrame {
            decisionHandler(.download)
            return
        }
        if url.host == base?.host && url.port == base?.port && url.scheme == "http" {
            if action.targetFrame == nil { NSWorkspace.shared.open(url); decisionHandler(.cancel) }
            else { decisionHandler(.allow) }
        } else {
            if url.scheme == "https", action.navigationType == .linkActivated { NSWorkspace.shared.open(url) }
            decisionHandler(.cancel)
        }
    }
    func webViewWebContentProcessDidTerminate(_ view: WKWebView) { fail("Map process stopped.") }
    func webView(_ view: WKWebView, didFailProvisionalNavigation nav: WKNavigation!, withError error: Error) { fail(error.localizedDescription) }
    func webView(_ view: WKWebView, didFail nav: WKNavigation!, withError error: Error) { fail(error.localizedDescription) }
    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
        poll?.cancel()
        poll = Task {
            var remaining = 80
            while remaining > 0 {
                if Task.isCancelled { return }
                // An occluded WebKit view may suspend its first animation frame.
                if !testing && view.window?.occlusionState.contains(.visible) == false {
                    try? await Task.sleep(for:.milliseconds(250))
                    continue
                }
                remaining -= 1
                if testing && [76, 60, 1].contains(remaining) {
                    let js = "JSON.stringify({visibility:document.visibilityState,map:document.querySelector('#map')?.dataset,error:window.testError})"
                    if let diagnostics = try? await view.evaluateJavaScript(js) {
                        print("Startup:", diagnostics)
                    }
                }
                // A hidden view has no display clock. Map controls require
                // only the loaded map; saving waits for the real worker reply.
                let check = "(() => {const d=document.querySelector('#map').dataset;return d.ready && (+d.cloudWorkerFrames>0 || document.hidden) ? (d.cloudKernel || 'hidden') : ''})()"
                if let kernel = try? await view.evaluateJavaScript(check) as? String, !kernel.isEmpty {
                    ready = true
                    if testing {
                        let test = """
                        const b=id=>document.getElementById(id);
                        b('play-game').click();
                        for(let i=0;b('home').open&&i<80;i++)await new Promise(resolve=>setTimeout(resolve,80));
                        if(b('home').open)return false;
                        b('pause').click();b('layer-toggle').click();
                        const ok=!b('layer-menu').hidden;b('layer-menu').querySelector('[data-layer="ir-ott"]').click();
                        return ok && b('map').closest('main').dataset.cloudLayer==='ir-ott' && b('layer-menu').hidden;
                        """
                        guard let ok = try? await view.callAsyncJavaScript(test, arguments: [:], in: nil, contentWorld: .page) as? Bool, ok else { fail("Map controls"); return }
                        let saveTest = """
                        const wait=async (stage,fn)=>{
                          window.testStage=stage;
                          const timeout=Date.now()+20000;
                          while(Date.now()<timeout){
                            if(fn())return;
                            await new Promise(resolve=>setTimeout(resolve,80));
                          }
                          throw Error(stage+': '+document.querySelector('.studio-notice').textContent);
                        };
                        const click=selector=>document.querySelector(selector).click();
                        // An occluded window does not guarantee an animation frame.
                        // Saving flushes the worker even without a display clock.
                        const roundTrip=async key=>{
                          if(key==='precipitation'){
                            click('[data-product="precipitation"]');
                            if(!document.querySelector('#satellite-scale[data-precip]:not([hidden])'))return false;
                          }else{
                            click('#layer-toggle');click('[data-layer="'+key+'"]');
                          }
                          click('#open-home');click('#manage-saves');
                          await wait(key+': open',()=>document.querySelector('#studio[open]:not([aria-busy]) #save-run:enabled'));
                          document.querySelector('#save-name').value='Self-test';
                          click('#studio-title button');
                          click('#save-run');
                          await wait(key+': write',()=>document.querySelector('#studio[open]:not([aria-busy]) .open-save'));
                          if(document.querySelector('.slot-list strong').textContent!=='Self-test')return false;
                          click('.open-save');click('.load-save');
                          await wait(key+': read',()=>!document.querySelector('#home[open]'));
                          click('#open-home');click('#manage-saves');
                          await wait(key+': reopen',()=>document.querySelector('#studio[open]:not([aria-busy]) .open-save'));
                          click('.remove');click('.remove');
                          await wait(key+': delete',()=>document.querySelector('#studio[open]:not([aria-busy]) .slot-list .empty'));
                          const map=document.querySelector('#map');
                          click('#studio-close');click('#play-game');
                          await wait(key+': return',()=>!document.querySelector('#home[open]'));
                          return map.closest('main').dataset.cloudLayer===key && map.dataset.renderedLayer===key && +map.dataset.cloudWorkerFrames>0;
                        };
                        for(const layer of ['snow','outbreak','precipitation']){
                          if(!await roundTrip(layer))throw Error('Restore mismatch: '+layer);
                        }
                        return document.querySelector('#map').dataset.cloudKernel;
                        """
                        do {
                            let passed = try await view.callAsyncJavaScript(saveTest, arguments: [:], in: nil, contentWorld: .page)
                            guard let renderer = passed as? String, !renderer.isEmpty else { fail("Save mismatch");return }
                            let studio = """
                            const $=s=>document.querySelector(s);
                            const tap=()=>$('#map').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
                            $('[data-product="cloud"]').click();
                            tap();
                            if(!$('#spawn-menu').hidden){$('[data-spawn="low"]').click();$('#spawn-title').click();$('#spawn-go').click();tap()}
                            const wait=async selector=>{
                              window.testStage=selector;
                              for(let i=0;i<80;i++){
                                const el=$(selector);
                                if(el)return el;
                                await new Promise(r=>setTimeout(r,80));
                              }
                              throw Error(selector+' '+$('.studio-notice').textContent);
                            };
                            (await wait('#storm-mods button')).click();
                            (await wait('.plate-preview canvas')).parentElement.click();
                            return !!$('#plate-viewer[open] canvas');
                            """
                            guard try await view.callAsyncJavaScript(studio, arguments: [:], in:nil, contentWorld:.page) as? Bool == true else {
                                fail("Cloud viewer");return
                            }
                            for _ in 0..<20 where commands != ["zoom"] { try await Task.sleep(for:.milliseconds(25)) }
                            guard commands == ["zoom"] else {fail("Viewer menu scope");return}
                            click("zoom-in")
                            let zoom = "new DOMMatrix(document.querySelector('#plate-viewer canvas').style.transform).a"
                            guard try await view.evaluateJavaScript(zoom) as? Double ?? 0 > 1 else { fail("Zoom in");return }
                            click("reset")
                            guard try await view.evaluateJavaScript(zoom) as? Double == 1 else { fail("Fit image");return }
                            print("PASS: bundled map, module worker, \(renderer), pause, OTT, snow, cold air, precipitation, isolated save/load/delete, satellite viewer and native zoom")
                        } catch { fail("Save test: \(error)");return }
                        exit(0)
                    }
                    return
                }
                try? await Task.sleep(for:.milliseconds(250))
            }
            if !Task.isCancelled { fail("The local atmosphere did not start.") }
        }
    }
}
