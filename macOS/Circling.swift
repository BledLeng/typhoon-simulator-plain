import SwiftUI
import WebKit
import UniformTypeIdentifiers

@main
enum CirclingEntry {
    @MainActor
    static func main() {
        guard CommandLine.arguments.contains("--self-test") else {
            CirclingApp.main()
            return
        }
        // Never construct the SwiftUI Scene during package tests. In particular,
        // do not restore a user window, join their Spaces, or activate the app.
        let application = NSApplication.shared
        guard application.setActivationPolicy(.prohibited) else { exit(2) }
        let session = MapSession()
        precondition(session.web.window == nil && !application.windows.contains(where: { $0.isVisible }))
        print("OFFSCREEN: isolated WKWebView, test display clock, no application window")
        session.start()
        withExtendedLifetime(session) { application.run() }
    }
}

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
                        .ignoresSafeArea(.container,edges:.top)
                        .background(Color(red:2/255,green:6/255,blue:16/255))
                }
            }
            .frame(minWidth: 680, minHeight: 510)
            .onAppear { session.start() }
            .onDisappear { session.stop() }
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1260, height: 800)
    }
}

struct MapView: NSViewRepresentable {
    let web: WKWebView
    func makeNSView(context: Context) -> WKWebView { web }
    func updateNSView(_ view: WKWebView, context: Context) {}
}

// Route map shortcuts to the game, without installing SwiftUI menu items.
// Unclaimed keys (including native text editing) stay with the responder chain.
@MainActor
final class GameWebView: WKWebView {
    var shortcut: ((NSEvent) -> Bool)?
    private var escapeMonitor: Any?

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        if let monitor = escapeMonitor {
            NSEvent.removeMonitor(monitor)
            escapeMonitor = nil
        }
        guard window != nil else { return }
        // AppKit can consume Escape for full-screen exit before WebKit sees
        // keyDown. Only claim an unmodified Escape in this game's own window.
        escapeMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard event.keyCode == 53,
                  event.modifierFlags.intersection([.command,.control,.shift,.option]).isEmpty,
                  let self, let window = self.window, event.window === window,
                  window.isKeyWindow, window.attachedSheet == nil else { return event }
            if let input = window.firstResponder as? NSTextInputClient, input.hasMarkedText() {
                return event
            }
            if !event.isARepeat { self.evaluateJavaScript("window.dispatchEvent(new Event('circling-escape'))") }
            return nil
        }
    }
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        if shortcut?(event) == true { return true }
        return super.performKeyEquivalent(with: event)
    }
}

@MainActor
final class MapSession: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler {
    @Published var error: String?
    @Published var ready = false
    @Published var commands = Set<String>()
    @Published var chinese = UserDefaults.standard.string(forKey:"language") == "zh"
    let web: GameWebView
    private var server: BundleServer?
    private var base: URL?
    private let testing = CommandLine.arguments.contains("--self-test")
    private var poll: Task<Void,Never>?

    override init() {
        if testing {
            let configuration = WKWebViewConfiguration()
            configuration.websiteDataStore = .nonPersistent()
            configuration.preferences.inactiveSchedulingPolicy = .none
            web = GameWebView(frame: NSRect(x:0, y:0, width:1260, height:800), configuration:configuration)
        } else {
            web = GameWebView()
        }
        super.init()
        web.shortcut = { [weak self] event in
            guard let self, self.ready, event.type == .keyDown,
                  let key = event.charactersIgnoringModifiers?.lowercased() else { return false }
            let flags = event.modifierFlags.intersection([.command, .shift, .option, .control])
            let command: (String, String)
            switch (flags, key) {
            case (.command, ","): command = ("settings", "open-settings")
            case (.command, "p"): command = ("play", "pause")
            case (.command, "k"): command = ("map", "find")
            case (.command, "l"): command = ("map", "layer-toggle")
            case (.command, "e"): command = ("map", "environment-edit-toggle")
            case ([.command,.shift], "r"): command = ("map", "info-toggle")
            case ([.command,.shift], "s"): command = ("export", "save-image")
            case (.command, "="), (.command, "+"), ([.command,.shift], "+"): command = ("zoom", "zoom-in")
            case (.command, "-"): command = ("zoom", "zoom-out")
            case (.command, "0"): command = ("zoom", "reset")
            default: return false
            }
            guard self.commands.contains(command.0) else { return false }
            if !event.isARepeat || command.0 == "zoom" { self.click(command.1) }
            return true
        }
        web.navigationDelegate = self
        web.uiDelegate = self
        if testing {
            // WKWebView has no display clock without an NSWindow. Only this
            // disposable test document uses a virtual display, never a save,
            // playback session or the actual frame-rate measurements.
            let diagnostics = """
            if (location.hostname === '127.0.0.1' && document.hidden) {
                const jobs = new Map();
                let id = 0, timer;
                function flush() {
                    timer = null;
                    const now = performance.now();
                    for (const key of Array.from(jobs.keys())) {
                        const fn = jobs.get(key);
                        jobs.delete(key);
                        if (fn) fn(now);
                    }
                }
                Object.defineProperty(document,'hidden',{value:false});
                Object.defineProperty(document,'visibilityState',{value:'visible'});
                window.requestAnimationFrame = fn => {
                    jobs.set(++id, fn);
                    if (!timer) timer = setTimeout(flush, 16);
                    return id;
                };
                window.cancelAnimationFrame = key => jobs.delete(key);
                // WebKit also suspends the document timeline while detached.
                // Advance finite CSS transitions with the same test clock so
                // real completion handlers run (including dialog close).
                const starts = new WeakMap();
                setInterval(() => {
                    const now = performance.now();
                    for (const a of document.getAnimations()) {
                        if (a.playState !== 'running' || !a.effect) continue;
                        const end = a.effect.getComputedTiming().endTime;
                        if (!Number.isFinite(end)) continue;
                        if (!starts.has(a)) starts.set(a, now - (a.currentTime || 0));
                        if (now - starts.get(a) >= end) a.finish();
                    }
                }, 32);
            }
            window.addEventListener('error', e => {
                window.testError = e.message || e.target?.src || 'Resource error';
            }, true);
            window.addEventListener('unhandledrejection', e => { window.testError = String(e.reason); });
            // An unavailable GPU path otherwise silently falls back to flat cloud tiles.
            const warn = console.warn.bind(console);
            console.warn = (...args) => {
                if (/Satellite detail unavailable|Thermal map fallback/.test(args[0]))
                    window.testRendererError = args.join(' ');
                warn(...args);
            };
            """
            web.configuration.userContentController.addUserScript(WKUserScript(source: diagnostics, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        // Tests opt in by importing external fixtures. Release bundles ship no presets.
        if testing, let folder = ProcessInfo.processInfo.environment["CIRCLING_PLUGIN_FIXTURES"] {
            let items = ["satellite","forecast","warm-core","incline"].compactMap { name -> Any? in
                let file = URL(fileURLWithPath:folder).appendingPathComponent("official-\(name).tmod")
                guard let bytes=try? Data(contentsOf:file) else {return nil}
                return try? JSONSerialization.jsonObject(with:bytes)
            }
            if items.count==4,let data = try? JSONSerialization.data(withJSONObject:["schema":4,"items":items]) {
                let script = "localStorage.setItem('circling:mods:1',decodeURIComponent(escape(atob('\(data.base64EncodedString())'))))"
                web.configuration.userContentController.addUserScript(WKUserScript(source:script, injectionTime:.atDocumentStart, forMainFrameOnly:true))
            }
        }
        // WebKit isolates localStorage by the ephemeral loopback port.
        for (key,item) in [("circlingMods","circling:mods:1"),("circlingPreferences","circling:preferences:v1")] {
            guard !testing, let saved = UserDefaults.standard.data(forKey:key) else { continue }
            let script = "if (location.hostname === '127.0.0.1') localStorage.setItem('\(item)',decodeURIComponent(escape(atob('\(saved.base64EncodedString())'))))"
            web.configuration.userContentController.addUserScript(WKUserScript(source:script, injectionTime:.atDocumentStart, forMainFrameOnly:true))
        }
        web.underPageBackgroundColor = NSColor(srgbRed:2/255,green:6/255,blue:16/255,alpha:1)
        // Route keyboard commands according to the visible game controls.
        // No polling on the render loop or tracking across map updates.
        let scope = """
        (()=>{
          const $=s=>document.querySelector(s);
          let last;
          const update=()=>{
            const actions=[];
            if(!$('dialog[open]:not(#home)'))actions.push('settings');
            if($('#plate-viewer[open]'))actions.push('zoom');
            else if($('#studio[open]:is(.plates,.incline)')){
              if($('#obs-play:enabled,#scan-play:enabled'))actions.push('play');
              if($('#save-image:enabled'))actions.push('export');
            }else if(!document.documentElement.hasAttribute('data-launch')&&!$('dialog[open]'))actions.push('map','play','zoom');
            const key=$('.game-menu:not([inert])')?'':actions.join(' ');
            if(last!==key){
              last=key;window.webkit.messageHandlers.circling.postMessage({commands:key});
            }
          };
          const observer=new MutationObserver(update);
          observer.observe(document.documentElement,{attributeFilter:['data-launch']});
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
                    try? await Task.sleep(for:.seconds(88))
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
          if(document.querySelector('.game-menu:not([inert])'))return;
          const key='\(id)',image=document.querySelector('#plate-viewer[open]');
          if(key==='open-settings'&&!document.querySelector('dialog[open]:not(#home)')){
            document.querySelector(document.querySelector('#home[open]')?'#start-preferences':'#open-settings')?.click();
            return;
          }
          if(image)image.dispatchEvent(new CustomEvent('image-command',{detail:key}));
          else if(document.querySelector('#studio[open]:is(.plates,.incline)')){
            if(key==='pause')document.querySelector('#obs-play,#scan-play')?.click();
            if(key==='save-image')document.getElementById('save-image')?.click();
          }else if(!document.documentElement.hasAttribute('data-launch')&&!document.querySelector('dialog[open]'))document.getElementById(key)?.click();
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
        if let change = message.body as? [String:String],let mods = change["mods"],mods.utf8.count < 2_200_000 {
            UserDefaults.standard.set(Data(mods.utf8),forKey:"circlingMods")
        } else if let settings = (message.body as? [String:String])?["preferences"],
                  settings.utf8.count <= 512, let data = settings.data(using:.utf8),
                  (try? JSONSerialization.jsonObject(with:data)) is [String:Any] {
            UserDefaults.standard.set(data,forKey:"circlingPreferences")
        } else if let lang = message.body as? String, ["zh","en"].contains(lang) {
            chinese = lang == "zh"
            UserDefaults.standard.set(lang,forKey:"language")
        }
    }
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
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
        if testing && view.window != nil { fail("Self-test acquired a window"); return }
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
                        window.testStage='initial controls';
                        const b=id=>document.getElementById(id);
                        const root=document.documentElement;
                        const map=b('map').closest('main');
                        if(!b('home').open || !root.hasAttribute('data-launch') || !map.inert ||
                           getComputedStyle(map).visibility!=='hidden')return false;
                        b('start-preferences').click();
                        if(!b('preferences').open)return false;
                        b('pref-split').click();
                        if(b('navigator').hidden && b('watch-strip').hidden)return false;
                        if(!b('navigator').hidden){
                          const nav=b('navigator'),r=nav.getBoundingClientRect();
                          const clock=map.querySelector('.simulation-clock').getBoundingClientRect();
                          if (r.left!==0 || r.top!==0 || r.bottom!==innerHeight ||
                              getComputedStyle(nav).borderRadius!=='0px' ||
                              Math.abs(clock.left+clock.right-innerWidth-r.right)>1 ||
                              !nav.contains(b('products')) || !nav.contains(b('find')))return false;
                        }
                        if(!document.hidden){
                          for(let i=0;i<35&&!b('preferences').style.clipPath;i++){
                            await new Promise(resolve=>setTimeout(resolve,40));
                          }
                          const edge=b('preferences').style;
                          if(!(edge.clipPath+edge.getPropertyValue('border-shape')).includes('path('))return false;
                        }
                        b('pref-split').click();
                        b('preferences').close();
                        window.testStage='first projection';
                        b('play-game').click();
                        for(let i=0;b('home').open&&i<80;i++)await new Promise(resolve=>setTimeout(resolve,80));
                        if(b('home').open||map.inert||root.hasAttribute('data-launch'))return false;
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
                              for(let i=0;i<(selector.includes('forecast-map')?200:80);i++){
                                const el=$(selector);
                                if(el)return el;
                                await new Promise(r=>setTimeout(r,80));
                              }
                              throw Error(selector+' '+$('.studio-notice').textContent);
                            };
                            (await wait('#storm-mods button')).click();
                            (await wait('#studio.plugin-picker [data-engine=warm-core]')).click();
                            const scan=await wait('.scan-stage canvas[data-product=atms]');
                            if(!(+scan.dataset.quality>0&&+scan.dataset.quality<=100))throw Error('Invalid quality');
                            (await wait('.reading .choices button:nth-child(2)')).click();
                            await wait('.scan-stage canvas[data-product=amsu]');
                            $('#studio-close').click();
                            (await wait('#storm-mods button')).click();
                            (await wait('#studio.plugin-picker [data-engine=incline]')).click();
                            const slope=await wait('.scan-stage canvas[data-render]');
                            if(!slope.width||!slope.height)throw Error('No inclined view');
                            window.slantBackend=slope.dataset.render;
                            $('#studio-close').click();
                            (await wait('#storm-mods button')).click();
                            (await wait('#studio.plugin-picker [data-engine=forecast]')).click();
                            await wait('#forecast-map[data-product=track][data-members="50"]');
                            $('.forecast-tabs [data-mode=members]').click();
                            await wait('#forecast-map[data-product=members]');
                            $('#studio-close').click();
                            (await wait('#storm-mods button')).click();
                            (await wait('#studio.plugin-picker [data-engine=satellite]')).click();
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
                            if let problem = try await view.evaluateJavaScript("window.testRendererError || ''") as? String, !problem.isEmpty {
                                fail("Cloud renderer: " + problem);return
                            }
                            let slant = try await view.evaluateJavaScript("window.slantBackend") as? String ?? "unavailable"
                            print("PASS: bundled map, module worker, \(renderer), pause, OTT, snow, cold air, precipitation, isolated save/load/delete, ATMS/AMSU-A, 50-member forecast, 2.5D \(slant), satellite viewer and native zoom")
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
