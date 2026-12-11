import ExpoModulesCore
import MapKit

// Apple Maps search for the location picker: as-you-type suggestions
// (MKLocalSearchCompleter, the same engine as the Maps search box) and a
// lookup of the picked suggestion's coordinates. Free, no key, no rate limit,
// and it knows gyms and crags by partial name. Nearby places rank first when
// the app passes the climber's last known position.
public class CocoPlaceSearchModule: Module {
  private lazy var completer = PlaceCompleter()

  public func definition() -> ModuleDefinition {
    Name("CocoPlaceSearch")

    // Suggestions for what's typed so far: [{ title, subtitle }], or null when
    // a newer query replaced this one before it answered
    AsyncFunction("complete") { (query: String, lat: Double?, lng: Double?, promise: Promise) in
      DispatchQueue.main.async {
        self.completer.complete(query: query, near: coordinate(lat, lng), promise: promise)
      }
    }

    // The place for a picked suggestion: { name, locality, lat, lng }, or null
    AsyncFunction("resolve") { (title: String, subtitle: String, lat: Double?, lng: Double?, promise: Promise) in
      let request = MKLocalSearch.Request()
      request.naturalLanguageQuery = subtitle.isEmpty ? title : "\(title), \(subtitle)"
      if let near = coordinate(lat, lng) {
        request.region = MKCoordinateRegion(center: near, latitudinalMeters: 100_000, longitudinalMeters: 100_000)
      }
      MKLocalSearch(request: request).start { response, _ in
        guard let item = response?.mapItems.first else { promise.resolve(nil); return }
        let placemark = item.placemark
        promise.resolve([
          "name": item.name ?? title,
          "locality": placemark.locality ?? "",
          "lat": placemark.coordinate.latitude,
          "lng": placemark.coordinate.longitude,
        ])
      }
    }
  }
}

private func coordinate(_ lat: Double?, _ lng: Double?) -> CLLocationCoordinate2D? {
  guard let lat, let lng else { return nil }
  return CLLocationCoordinate2D(latitude: lat, longitude: lng)
}

private final class PlaceCompleter: NSObject, MKLocalSearchCompleterDelegate {
  private let completer = MKLocalSearchCompleter()
  private var pending: Promise?

  override init() {
    super.init()
    completer.delegate = self
    completer.resultTypes = [.pointOfInterest, .address]
  }

  // Main thread only (the completer's delegate calls arrive there too)
  func complete(query: String, near: CLLocationCoordinate2D?, promise: Promise) {
    pending?.resolve(nil) // superseded; JS drops it
    pending = nil
    let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { promise.resolve([[String: String]]()); return }
    if let near {
      completer.region = MKCoordinateRegion(center: near, latitudinalMeters: 50_000, longitudinalMeters: 50_000)
    }
    // Same text as last time: the delegate won't fire again, so answer now
    if trimmed == completer.queryFragment {
      promise.resolve(Self.rows(completer.results))
      return
    }
    pending = promise
    completer.queryFragment = trimmed
  }

  func completerDidUpdateResults(_ completer: MKLocalSearchCompleter) {
    pending?.resolve(Self.rows(completer.results))
    pending = nil
  }

  func completer(_ completer: MKLocalSearchCompleter, didFailWithError error: Error) {
    pending?.resolve([[String: String]]())
    pending = nil
  }

  private static func rows(_ results: [MKLocalSearchCompletion]) -> [[String: String]] {
    results.prefix(8).map { ["title": $0.title, "subtitle": $0.subtitle] }
  }
}
