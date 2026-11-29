import Foundation

/// Reads what someone pastes into "Join a neighbor's board": a web link (…?board=oak-street-4f2a),
/// a porchlight://board/<id> link, or a bare code. Returns a cleaned board id, or nil.
enum BoardLinkParser {
    static func parse(_ raw: String) -> String? {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }
        var candidate = text
        if let url = URL(string: text), let scheme = url.scheme?.lowercased() {
            if scheme == "porchlight" {
                let path = url.pathComponents.filter { $0 != "/" }
                if url.host == "board" {
                    candidate = path.first ?? ""
                } else {
                    candidate = url.host ?? path.first ?? ""
                }
            } else if scheme == "http" || scheme == "https" {
                candidate = URLComponents(url: url, resolvingAgainstBaseURL: false)?
                    .queryItems?.first(where: { $0.name == "board" })?.value ?? ""
            }
        } else if let range = text.range(of: #"[?&]board=([^&#\s]+)"#, options: .regularExpression) {
            candidate = String(text[range]).components(separatedBy: "=").last?.removingPercentEncoding ?? ""
        }
        let lowered = candidate.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let dashed = lowered.replacingOccurrences(of: "[^a-z0-9-]+", with: "-", options: .regularExpression)
        let trimmed = dashed.trimmingCharacters(in: CharacterSet(charactersIn: "-"))
        return trimmed.isEmpty ? nil : trimmed
    }
}
