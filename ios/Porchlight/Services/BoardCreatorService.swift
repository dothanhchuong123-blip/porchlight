import CoreLocation
import Foundation

struct GeocodedPlace: Equatable, Sendable {
    let lat: Double
    let lng: Double
    let suggestedName: String
    let displayName: String
}

enum BoardCreatorError: LocalizedError {
    case emptyQuery
    case geocodeFailed(String)
    case overpassFailed(String)
    case locationUnavailable(String)

    var errorDescription: String? {
        switch self {
        case .emptyQuery:
            return "Type a street address or town first."
        case let .geocodeFailed(msg), let .overpassFailed(msg), let .locationUnavailable(msg):
            return msg
        }
    }
}

final class BoardCreatorService: NSObject, CLLocationManagerDelegate {
    private static let nominatimBase = "https://nominatim.openstreetmap.org"
    static let overpassEndpoints = [
        "https://overpass-api.de/api/interpreter",
        "https://overpass.kumi.systems/api/interpreter",
        "https://overpass.private.coffee/api/interpreter",
    ]
    private static let retryDelaysSec: [UInt64] = [2, 5]

    private struct NominatimAddress: Decodable {
        let road: String?
        let neighbourhood: String?
        let suburb: String?
        let hamlet: String?
        let village: String?
        let town: String?
        let city: String?
        let county: String?
    }

    private struct NominatimPlace: Decodable {
        let lat: String?
        let lon: String?
        let displayName: String?
        let name: String?
        let address: NominatimAddress?

        enum CodingKeys: String, CodingKey {
            case lat, lon, name, address
            case displayName = "display_name"
        }
    }

    private let session: URLSession
    private var locationContinuation: CheckedContinuation<MapLatLng, Error>?
    private var locationManager: CLLocationManager?

    override init() {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 28
        config.timeoutIntervalForResource = 35
        self.session = URLSession(configuration: config)
        super.init()
    }

    private func formatSuggestedName(_ place: NominatimPlace) -> String {
        let addr = place.address
        let locality = [
            addr?.hamlet, addr?.village, addr?.town, addr?.city,
            addr?.suburb, addr?.neighbourhood, addr?.county,
        ].compactMap { $0 }.first(where: { !$0.isEmpty }) ?? ""
        let road = addr?.road ?? ""

        var raw = ""
        if !locality.isEmpty && !road.isEmpty {
            raw = "\(locality), \(road) area"
        } else if !locality.isEmpty {
            raw = locality
        } else if !road.isEmpty {
            raw = "\(road) area"
        } else if let name = place.name, !name.isEmpty {
            raw = name
        } else if let disp = place.displayName, !disp.isEmpty {
            raw = disp.split(separator: ",").prefix(2).map { $0.trimmingCharacters(in: .whitespaces) }.joined(separator: ", ")
        }

        let collapsed = raw.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let clean = String(collapsed.prefix(80))
        return clean.isEmpty ? "Neighborhood board" : clean
    }

    func geocodeAddress(_ query: String) async throws -> GeocodedPlace {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            throw BoardCreatorError.emptyQuery
        }
        guard let encoded = trimmed.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
              let url = URL(string: "\(Self.nominatimBase)/search?format=jsonv2&limit=1&addressdetails=1&q=\(encoded)") else {
            throw BoardCreatorError.geocodeFailed("Couldn't look up that address right now.")
        }

        var req = URLRequest(url: url)
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue("Porchlight/1.0 (iOS)", forHTTPHeaderField: "User-Agent")

        let (data, response): (Data, URLResponse)
        do {
            (data, response) = try await session.data(for: req)
        } catch {
            throw BoardCreatorError.geocodeFailed("Couldn't look up that address right now. Check your signal and try again.")
        }

        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw BoardCreatorError.geocodeFailed("Couldn't look up that address right now. Try again in a moment.")
        }

        guard let rows = try? JSONDecoder().decode([NominatimPlace].self, from: data),
              let first = rows.first,
              let latStr = first.lat, let lonStr = first.lon,
              let lat = Double(latStr), let lng = Double(lonStr),
              lat.isFinite, lng.isFinite else {
            throw BoardCreatorError.geocodeFailed("Couldn't find that address. Try a street and town.")
        }

        return GeocodedPlace(
            lat: lat,
            lng: lng,
            suggestedName: formatSuggestedName(first),
            displayName: first.displayName ?? trimmed
        )
    }

    func reverseGeocodePlace(lat: Double, lng: Double) async -> String {
        guard let url = URL(string: "\(Self.nominatimBase)/reverse?format=jsonv2&lat=\(lat)&lon=\(lng)&addressdetails=1") else {
            return "My neighborhood"
        }
        var req = URLRequest(url: url)
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue("Porchlight/1.0 (iOS)", forHTTPHeaderField: "User-Agent")
        do {
            let (data, response) = try await session.data(for: req)
            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                  let place = try? JSONDecoder().decode(NominatimPlace.self, from: data) else {
                return "My neighborhood"
            }
            return formatSuggestedName(place)
        } catch {
            return "My neighborhood"
        }
    }

    func fetchOverpassMap(
        center: MapLatLng,
        radiusM: Int = MapBuilder.defaultRadiusM,
        onProgress: (@MainActor (String) -> Void)? = nil
    ) async throws -> OverpassResponse {
        let query = MapBuilder.buildOverpassQuery(center: center, radiusM: radiusM)
        var components = URLComponents()
        components.queryItems = [URLQueryItem(name: "data", value: query)]
        let formBody = Data((components.percentEncodedQuery ?? "").utf8)

        var lastError = BoardCreatorError.overpassFailed("OpenStreetMap didn't respond right now. Try again in a moment.")
        let retryableStatuses = Set([429, 502, 503, 504])

        for attempt in 0..<Self.overpassEndpoints.count {
            try Task.checkCancellation()
            if attempt > 0, let onProgress {
                await onProgress("Map server busy — trying backup OpenStreetMap mirror…")
            }

            let endpoint = Self.overpassEndpoints[attempt]
            guard let url = URL(string: endpoint) else { continue }
            var req = URLRequest(url: url)
            req.httpMethod = "POST"
            req.httpBody = formBody
            req.setValue("application/json", forHTTPHeaderField: "Accept")
            req.setValue("application/x-www-form-urlencoded; charset=UTF-8", forHTTPHeaderField: "Content-Type")
            req.setValue("Porchlight/1.0 (iOS)", forHTTPHeaderField: "User-Agent")

            do {
                let (data, response) = try await session.data(for: req)
                try Task.checkCancellation()
                if let http = response as? HTTPURLResponse {
                    if (200..<300).contains(http.statusCode),
                       let parsed = try? JSONDecoder().decode(OverpassResponse.self, from: data) {
                        return parsed
                    }
                    if !retryableStatuses.contains(http.statusCode) && http.statusCode < 500 {
                        throw BoardCreatorError.overpassFailed("Overpass API request failed (\(http.statusCode)).")
                    }
                    lastError = .overpassFailed("OpenStreetMap didn't respond right now (\(http.statusCode)). Try again in a moment.")
                }
            } catch is CancellationError {
                throw CancellationError()
            } catch let err as BoardCreatorError {
                throw err
            } catch {
                lastError = .overpassFailed("OpenStreetMap didn't respond right now. Try again in a moment.")
            }

            if attempt < Self.overpassEndpoints.count - 1 {
                let delay = Self.retryDelaysSec[min(attempt, Self.retryDelaysSec.count - 1)]
                try await Task.sleep(for: .seconds(delay))
            }
        }

        throw lastError
    }

    @MainActor
    func requestCurrentLocation() async throws -> MapLatLng {
        let manager = CLLocationManager()
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
        self.locationManager = manager
        manager.delegate = self

        let status = manager.authorizationStatus
        if status == .denied || status == .restricted {
            throw BoardCreatorError.locationUnavailable("Location wasn't shared. Type a street and town below instead.")
        }

        return try await withCheckedThrowingContinuation { continuation in
            self.locationContinuation = continuation
            if status == .notDetermined {
                manager.requestWhenInUseAuthorization()
            } else {
                manager.requestLocation()
            }
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        if status == .authorizedWhenInUse || status == .authorizedAlways {
            manager.requestLocation()
        } else if status == .denied || status == .restricted {
            locationContinuation?.resume(throwing: BoardCreatorError.locationUnavailable("Location wasn't shared. Type a street and town below instead."))
            locationContinuation = nil
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let loc = locations.last else { return }
        locationContinuation?.resume(returning: MapLatLng(lat: loc.coordinate.latitude, lng: loc.coordinate.longitude))
        locationContinuation = nil
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        locationContinuation?.resume(throwing: BoardCreatorError.locationUnavailable("Couldn't get your location. Type a street and town below."))
        locationContinuation = nil
    }
}
