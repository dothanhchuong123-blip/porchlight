import Foundation

enum CardKind: String, CaseIterable, Codable, Sendable {
    case need
    case offer
    case info
}

enum CardCategory: String, CaseIterable, Codable, Sendable {
    case water
    case food
    case medical
    case power
    case shelter
    case transport
    case rescue
    case supplies
    case other
}

enum CardUrgency: String, CaseIterable, Codable, Sendable {
    case critical
    case high
    case normal
}

enum CardStatus: String, CaseIterable, Codable, Sendable {
    case open
    case matched
    case resolved
}

enum AiSource: String, CaseIterable, Codable, Sendable {
    case onDevice = "on_device"
    case cloud = "cloud"
    case pending = "pending"
}

enum OnDeviceStatus: String, CaseIterable, Codable, Sendable {
    case unsupported
    case unavailable
    case downloadable
    case downloading
    case available
}

enum RouteTarget: String, Codable, Sendable {
    case onDevice = "on_device"
    case cloud = "cloud"
    case queue = "queue"
}

enum RouteCode: String, CaseIterable, Codable, Sendable {
    case onDeviceReady = "on_device_ready"
    case longNote = "long_note"
    case language = "language"
    case onDeviceUnavailable = "on_device_unavailable"
    case onDeviceDownloading = "on_device_downloading"
    case onDeviceUnsupported = "on_device_unsupported"
    case offlineQueued = "offline_queued"
    case simulatedOfflineDevice = "simulated_offline_device"
    case simulatedOfflineQueued = "simulated_offline_queued"
    case cloudRetryInvalidOutput = "cloud_retry_invalid_output"
    case cloudErrorQueued = "cloud_error_queued"
    case neighborDevice = "neighbor_device"
    case remoteConfigForceCloud = "remote_config_force_cloud"
    case conformalDeferral = "conformal_deferral"
}

enum CardHazardBlockage: String, CaseIterable, Codable, Sendable {
    case vehicleOnly = "vehicle_only"
    case impassableAll = "impassable_all"
    case liveWireAvoid = "live_wire_avoid"
}

struct CardHazard: Equatable, Codable, Sendable {
    let blockage: CardHazardBlockage
    let quote: String
}

struct CardDeadline: Equatable, Codable, Sendable {
    let hoursRemaining: Double
    let deadlineAtMs: Int64
    let resourceLabel: String
    let quote: String
}

struct CardSupplyCapability: Equatable, Codable, Sendable {
    let item: String
    let capacityCount: Int
    let quote: String
}

enum ModelFamily: String, CaseIterable, Codable, Sendable {
    case appleFoundationModels = "apple-foundation-models"
    case geminiNano = "gemini-nano"
}

struct DistilledPatch: Equatable, Codable, Sendable {
    let patternLabel: String
    let syntheticExampleInput: String
    let expectedKind: CardKind
    let expectedCategory: CardCategory
    let expectedUrgency: CardUrgency
    let rationale: String
}

struct CalibrationProfileDoc: Equatable, Codable, Sendable {
    let modelFamily: ModelFamily
    let version: Int
    let targetAlpha: Double
    let threshold: Double
    let sampleCount: Int
    let isWarmStart: Bool
    let empiricalRisk: Double
    let onDeviceCoverage: Double
    let criticalRecall: Double?
    let patches: [DistilledPatch]
    let updatedAtMs: Int64
    let signerUid: String
    let signerKey: String
    let sig: String
}

struct RouteDecision: Equatable, Sendable {
    let route: RouteTarget
    let code: RouteCode
    let reason: String
}

enum BoardFilter: String, CaseIterable, Identifiable, Sendable {
    case all
    case need
    case offer
    case info
    case critical

    var id: String { rawValue }

    var label: String {
        switch self {
        case .all: return "All"
        case .need: return "Needs"
        case .offer: return "Can share"
        case .info: return "Updates"
        case .critical: return "Urgent"
        }
    }
}

enum MatchStatus: String, CaseIterable, Codable, Sendable {
    case suggested
    case accepted
    case dismissed
}

struct BriefDoc: Identifiable, Equatable, Sendable {
    let id: String
    let headline: String
    let text: String
    let postCount: Int
    let model: String
    let latencyMs: Int
    let createdAtMs: Int64
    let createdBy: String
}

struct MatchDoc: Identifiable, Equatable, Sendable {
    let id: String
    let briefId: String
    let needId: String
    let offerId: String
    let needQuote: String
    let offerQuote: String
    let reason: String
    let distanceM: Double?
    let status: MatchStatus
}

enum ReviewState: String, CaseIterable, Codable, Sendable {
    case claimed
    case done
    case failed
}

enum ReviewOutcome: String, CaseIterable, Codable, Sendable {
    case pending
    case accepted
    case dismissed
}

enum ReviewField: String, CaseIterable, Codable, Sendable {
    case kind
    case category
    case urgency
    case peopleCount
    case street
}

struct ReviewChange: Equatable, Codable, Sendable {
    let field: ReviewField
    let phoneText: String
    let cloudText: String
    let quote: String?
}

struct ReviewDoc: Identifiable, Equatable, Sendable {
    let id: String
    let cardId: String
    let state: ReviewState
    let agreed: [ReviewField]
    let changes: [ReviewChange]
    let model: String?
    let reviewedAtMs: Int64?
    let outcome: ReviewOutcome?
    let outcomeAtMs: Int64?
}

struct BoardMeta: Equatable, Sendable {
    let name: String
    let area: String?
    let streetNames: [String]
    let isDemo: Bool

    init(name: String, area: String?, streetNames: [String], isDemo: Bool = false) {
        self.name = name
        self.area = area
        self.streetNames = streetNames
        self.isDemo = isDemo
    }

    static func empty(boardId: String) -> BoardMeta {
        BoardMeta(name: DisplayHelpers.formatBoardName(boardId), area: nil, streetNames: [], isDemo: false)
    }
}

struct StructuredCardDraft: Identifiable, Equatable, Sendable {
    let id: UUID
    var kind: CardKind
    var category: CardCategory
    var urgency: CardUrgency
    var summary: String
    var peopleCount: Int?
    var locationHint: String?
    var street: String?
    var quote: String?
    var conformalScore: Double?
    var conformalThreshold: Double?
    var needsSecondCheck: Bool
    var deferredFromOnDevice: Bool
    var calibrationProfileVersion: Int?
    var hazard: CardHazard?
    var deadline: CardDeadline?
    var supplyCapability: CardSupplyCapability?

    init(
        id: UUID = UUID(),
        kind: CardKind,
        category: CardCategory,
        urgency: CardUrgency,
        summary: String,
        peopleCount: Int? = nil,
        locationHint: String? = nil,
        street: String? = nil,
        quote: String? = nil,
        conformalScore: Double? = nil,
        conformalThreshold: Double? = nil,
        needsSecondCheck: Bool = false,
        deferredFromOnDevice: Bool = false,
        calibrationProfileVersion: Int? = nil,
        hazard: CardHazard? = nil,
        deadline: CardDeadline? = nil,
        supplyCapability: CardSupplyCapability? = nil
    ) {
        self.id = id
        self.kind = kind
        self.category = category
        self.urgency = urgency
        self.summary = summary
        self.peopleCount = peopleCount
        self.locationHint = locationHint
        self.street = street
        self.quote = quote
        self.conformalScore = conformalScore
        self.conformalThreshold = conformalThreshold
        self.needsSecondCheck = needsSecondCheck
        self.deferredFromOnDevice = deferredFromOnDevice
        self.calibrationProfileVersion = calibrationProfileVersion
        self.hazard = hazard
        self.deadline = deadline
        self.supplyCapability = supplyCapability
    }
}

struct PostDoc: Identifiable, Equatable, Sendable {
    let id: String
    let rawText: String
    let authorUid: String
    let authorName: String
    let aiSource: AiSource
    let routeCode: RouteCode
    let routeReason: String
    let fallbackReason: String?
    let latencyMs: Int?
    let modelVersion: String?
    let cardCount: Int
    let claimedBy: String?
    let claimedAt: Int64?
    let clientCreatedAt: Int64
    let createdAtMs: Int64
    let hasPendingWrites: Bool
    let sortedByName: String?
    let sortedByKey: String?

    init(
        id: String,
        rawText: String,
        authorUid: String,
        authorName: String,
        aiSource: AiSource,
        routeCode: RouteCode,
        routeReason: String,
        fallbackReason: String?,
        latencyMs: Int?,
        modelVersion: String?,
        cardCount: Int,
        claimedBy: String?,
        claimedAt: Int64?,
        clientCreatedAt: Int64,
        createdAtMs: Int64,
        hasPendingWrites: Bool,
        sortedByName: String? = nil,
        sortedByKey: String? = nil
    ) {
        self.id = id
        self.rawText = rawText
        self.authorUid = authorUid
        self.authorName = authorName
        self.aiSource = aiSource
        self.routeCode = routeCode
        self.routeReason = routeReason
        self.fallbackReason = fallbackReason
        self.latencyMs = latencyMs
        self.modelVersion = modelVersion
        self.cardCount = cardCount
        self.claimedBy = claimedBy
        self.claimedAt = claimedAt
        self.clientCreatedAt = clientCreatedAt
        self.createdAtMs = createdAtMs
        self.hasPendingWrites = hasPendingWrites
        self.sortedByName = sortedByName
        self.sortedByKey = sortedByKey
    }
}

struct CardGeoPoint: Equatable, Codable, Sendable {
    let lat: Double
    let lng: Double
    let accuracyM: Double
}

struct CardDoc: Identifiable, Equatable, Sendable {
    let id: String
    let postId: String
    let rawText: String
    let kind: CardKind
    let category: CardCategory
    let urgency: CardUrgency
    let summary: String
    let peopleCount: Int?
    let locationHint: String?
    let street: String?
    let duplicateOf: String?
    let geo: CardGeoPoint?
    let status: CardStatus
    let aiSource: AiSource
    let routeCode: RouteCode
    let routeReason: String
    let fallbackReason: String?
    let latencyMs: Int?
    let modelVersion: String?
    let authorUid: String
    let authorName: String
    let clientCreatedAt: Int64
    let createdAtMs: Int64
    let hasPendingWrites: Bool
    let authorKey: String?
    let sig: String?
    let relayedBy: String?
    let relayedByName: String?
    let relayHops: Int?
    let statusUpdatedAt: Int64?
    let sortedByName: String?
    let sortedByKey: String?
    let sortedBySig: String?
    let conformalScore: Double?
    let conformalThreshold: Double?
    let needsSecondCheck: Bool
    let deferredFromOnDevice: Bool
    let calibrationProfileVersion: Int?
    let hazard: CardHazard?
    let deadline: CardDeadline?
    let supplyCapability: CardSupplyCapability?

    init(
        id: String,
        postId: String,
        rawText: String,
        kind: CardKind,
        category: CardCategory,
        urgency: CardUrgency,
        summary: String,
        peopleCount: Int? = nil,
        locationHint: String? = nil,
        street: String? = nil,
        duplicateOf: String? = nil,
        geo: CardGeoPoint? = nil,
        status: CardStatus = .open,
        aiSource: AiSource = .onDevice,
        routeCode: RouteCode = .onDeviceReady,
        routeReason: String = "",
        fallbackReason: String? = nil,
        latencyMs: Int? = nil,
        modelVersion: String? = nil,
        authorUid: String,
        authorName: String,
        clientCreatedAt: Int64,
        createdAtMs: Int64? = nil,
        hasPendingWrites: Bool = false,
        authorKey: String? = nil,
        sig: String? = nil,
        relayedBy: String? = nil,
        relayedByName: String? = nil,
        relayHops: Int? = nil,
        statusUpdatedAt: Int64? = nil,
        sortedByName: String? = nil,
        sortedByKey: String? = nil,
        sortedBySig: String? = nil,
        conformalScore: Double? = nil,
        conformalThreshold: Double? = nil,
        needsSecondCheck: Bool = false,
        deferredFromOnDevice: Bool = false,
        calibrationProfileVersion: Int? = nil,
        hazard: CardHazard? = nil,
        deadline: CardDeadline? = nil,
        supplyCapability: CardSupplyCapability? = nil
    ) {
        self.id = id
        self.postId = postId
        self.rawText = rawText
        self.kind = kind
        self.category = category
        self.urgency = urgency
        self.summary = summary
        self.peopleCount = peopleCount
        self.locationHint = locationHint
        self.street = street
        self.duplicateOf = duplicateOf
        self.geo = geo
        self.status = status
        self.aiSource = aiSource
        self.routeCode = routeCode
        self.routeReason = routeReason
        self.fallbackReason = fallbackReason
        self.latencyMs = latencyMs
        self.modelVersion = modelVersion
        self.authorUid = authorUid
        self.authorName = authorName
        self.clientCreatedAt = clientCreatedAt
        self.createdAtMs = createdAtMs ?? clientCreatedAt
        self.hasPendingWrites = hasPendingWrites
        self.authorKey = authorKey
        self.sig = sig
        self.relayedBy = relayedBy
        self.relayedByName = relayedByName
        self.relayHops = relayHops
        self.statusUpdatedAt = statusUpdatedAt
        self.sortedByName = sortedByName
        self.sortedByKey = sortedByKey
        self.sortedBySig = sortedBySig
        self.conformalScore = conformalScore
        self.conformalThreshold = conformalThreshold
        self.needsSecondCheck = needsSecondCheck
        self.deferredFromOnDevice = deferredFromOnDevice
        self.calibrationProfileVersion = calibrationProfileVersion
        self.hazard = hazard
        self.deadline = deadline
        self.supplyCapability = supplyCapability
    }
}

enum StructureResult: Equatable, Sendable {
    case structured(
        items: [StructuredCardDraft],
        aiSource: AiSource,
        routeCode: RouteCode,
        routeReason: String,
        fallbackReason: String?,
        latencyMs: Int,
        modelVersion: String,
        warnings: [String]
    )
    case queued(
        routeCode: RouteCode,
        routeReason: String,
        fallbackReason: String?,
        latencyMs: Int?,
        error: String?
    )
}
