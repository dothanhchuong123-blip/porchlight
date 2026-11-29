import Foundation
import Observation
import os
import FirebaseAuth
import FirebaseFirestore

@MainActor
@Observable
final class AuthService {
    private static let displayNameKey = "porchlight.displayName"
    private static let onboardedKey = "porchlight.onboarded"
    private static let hasChosenBoardKey = "porchlight.hasChosenBoard"
    private static let boardIdKey = "porchlight.boardId"
    private static let clientIdKey = "porchlight.clientId"
    static let maxDisplayNameLength = 60

    private let logger = Logger(subsystem: "com.porchlight.app", category: "Auth")
    private var db: Firestore { Firestore.firestore() }
    private var authListener: AuthStateDidChangeListenerHandle?

    private(set) var uid: String?
    private(set) var authError: String?
    var displayName: String
    var boardId: String
    var isOnboarded: Bool
    /// False until someone picks a board from Home (start, join, or the demo). People who joined before Home existed skip it.
    private(set) var hasChosenBoard: Bool

    let clientId: String

    init() {
        let defaults = UserDefaults.standard
        let storedName = Self.sanitizeDisplayName(defaults.string(forKey: Self.displayNameKey) ?? "")
        let storedBoard = DisplayHelpers.sanitizeBoardId(defaults.string(forKey: Self.boardIdKey))
        let storedOnboarded = defaults.bool(forKey: Self.onboardedKey) && !storedName.isEmpty

        if let existingClientId = defaults.string(forKey: Self.clientIdKey), !existingClientId.isEmpty {
            self.clientId = existingClientId
        } else {
            let newId = "ios-\(UUID().uuidString.lowercased())"
            defaults.set(newId, forKey: Self.clientIdKey)
            self.clientId = newId
        }

        self.displayName = storedName
        self.boardId = storedBoard
        self.isOnboarded = storedOnboarded
        self.hasChosenBoard = defaults.bool(forKey: Self.hasChosenBoardKey) || storedOnboarded
        self.uid = Auth.auth().currentUser?.uid
    }

    static func sanitizeDisplayName(_ raw: String) -> String {
        let collapsed = raw.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return String(collapsed.prefix(maxDisplayNameLength))
    }

    func start(
        onUserReady: (@MainActor (String) -> Void)? = nil,
        onAuthError: (@MainActor (String) -> Void)? = nil
    ) {
        guard authListener == nil else { return }
        authListener = Auth.auth().addStateDidChangeListener { [weak self] _, user in
            Task { @MainActor in
                guard let self else { return }
                if let user {
                    let changed = self.uid != user.uid
                    self.uid = user.uid
                    self.authError = nil
                    self.logger.info("Signed in anonymously uid=\(user.uid, privacy: .public)")
                    if changed {
                        onUserReady?(user.uid)
                    }
                } else {
                    self.uid = nil
                    await self.signInAnonymouslyIfNeeded()
                    if let err = self.authError {
                        onAuthError?(err)
                    }
                }
            }
        }
    }

    func signInAnonymouslyIfNeeded() async {
        if let existing = Auth.auth().currentUser {
            uid = existing.uid
            return
        }
        do {
            let result = try await Auth.auth().signInAnonymously()
            uid = result.user.uid
            authError = nil
            logger.info("Anonymous sign-in succeeded uid=\(result.user.uid, privacy: .public)")
        } catch {
            authError = "Could not start an anonymous session yet: \(error.localizedDescription)"
            logger.error("Anonymous sign-in failed: \(error.localizedDescription, privacy: .public)")
        }
    }

    func setHasChosenBoard(_ value: Bool) {
        hasChosenBoard = value
        UserDefaults.standard.set(value, forKey: Self.hasChosenBoardKey)
    }

    func setBoardId(_ raw: String) {
        let cleaned = DisplayHelpers.sanitizeBoardId(raw)
        boardId = cleaned
        UserDefaults.standard.set(cleaned, forKey: Self.boardIdKey)
    }

    #if DEBUG
    func applyDemoIdentity(name: String?, boardId rawBoardId: String?) {
        let defaults = UserDefaults.standard
        if let name {
            let cleanName = Self.sanitizeDisplayName(name)
            let finalName = cleanName.isEmpty ? "Neighbor" : cleanName
            displayName = finalName
            isOnboarded = true
            defaults.set(finalName, forKey: Self.displayNameKey)
            defaults.set(true, forKey: Self.onboardedKey)
        }
        if let rawBoardId {
            setBoardId(rawBoardId)
        }
    }
    #endif

    @discardableResult
    func saveIdentity(rawName: String, rawBoardId: String?, isOffline: Bool) async -> String {
        let cleanName = Self.sanitizeDisplayName(rawName)
        let finalName = cleanName.isEmpty ? "Neighbor" : cleanName
        displayName = finalName
        isOnboarded = true

        let defaults = UserDefaults.standard
        defaults.set(finalName, forKey: Self.displayNameKey)
        defaults.set(true, forKey: Self.onboardedKey)

        if let rawBoardId {
            setBoardId(rawBoardId)
        }

        if uid == nil && !isOffline {
            await signInAnonymouslyIfNeeded()
        }

        if let uid {
            writeUserDisplayName(uid: uid, displayName: finalName, isOffline: isOffline)
        }

        return finalName
    }

    func writeUserDisplayName(uid: String, displayName: String, isOffline: Bool) {
        let ref = db.collection("users").document(uid)
        let payload: [String: Any] = [
            "displayName": displayName,
            "updatedAt": FieldValue.serverTimestamp(),
        ]
        if isOffline {
            ref.setData(payload, merge: true)
            return
        }
        Task {
            do {
                try await ref.setData(payload, merge: true)
            } catch {
                logger.warning("Failed to mirror users/\(uid, privacy: .public): \(error.localizedDescription, privacy: .public)")
            }
        }
    }
}
