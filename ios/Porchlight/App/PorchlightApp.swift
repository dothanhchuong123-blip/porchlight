import SwiftUI
import FirebaseCore
import FirebaseAppCheck
import FirebaseFirestore

@main
struct PorchlightApp: App {
    @State private var store: AppStore

    init() {
        #if DEBUG || targetEnvironment(simulator)
        AppCheck.setAppCheckProviderFactory(AppCheckDebugProviderFactory())
        #else
        AppCheck.setAppCheckProviderFactory(PorchlightAppAttestProviderFactory())
        #endif
        FirebaseApp.configure()
        // Firestore offline persistence is enabled by default on iOS; keep it explicitly enabled.
        let settings = Firestore.firestore().settings
        settings.cacheSettings = PersistentCacheSettings()
        Firestore.firestore().settings = settings
        _store = State(initialValue: AppStore())
    }

    var body: some Scene {
        WindowGroup {
            Group {
                if store.authService.hasChosenBoard {
                    BoardScreen(store: store)
                } else {
                    HomeView(store: store)
                }
            }
                .tint(PorchlightColor.ink)
                .onAppear {
                    store.start()
                }
                .onOpenURL { url in
                    store.handleIncomingURL(url)
                }
        }
    }
}

final class PorchlightAppAttestProviderFactory: NSObject, AppCheckProviderFactory {
    func createProvider(with app: FirebaseApp) -> (any AppCheckProvider)? {
        AppAttestProvider(app: app)
    }
}
