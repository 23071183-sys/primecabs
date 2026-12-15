// Session (token in secure storage), the API client, and the data the screens share.
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:primecabs_core/primecabs_core.dart';

/// Where the API lives. Set with `--dart-define=API_URL=https://primecabs-api.onrender.com`.
/// Without it, development builds use this computer: the web preview's host, the Android
/// emulator's alias for the host (10.0.2.2), or localhost for the iPhone Simulator.
String apiBaseUrl() {
  const fromBuild = String.fromEnvironment('API_URL');
  if (fromBuild.isNotEmpty) return fromBuild;
  if (kIsWeb) return '${Uri.base.scheme}://${Uri.base.host}:4000';
  if (defaultTargetPlatform == TargetPlatform.android) return 'http://10.0.2.2:4000';
  return 'http://localhost:4000';
}

const _tokenKey = 'pc_customer_token';

class Session {
  const Session({required this.ready, this.token});
  final bool ready;
  final String? token;
  bool get signedIn => token != null;
}

class SessionNotifier extends Notifier<Session> {
  final _storage = const FlutterSecureStorage();

  @override
  Session build() {
    _restore();
    return const Session(ready: false);
  }

  Future<void> _restore() async {
    String? token;
    try {
      token = await _storage.read(key: _tokenKey);
    } catch (_) {
      token = null; // storage unavailable: start signed out
    }
    state = Session(ready: true, token: token);
  }

  Future<void> signIn(String token) async {
    try {
      await _storage.write(key: _tokenKey, value: token);
    } catch (_) {/* session lasts until the app closes */}
    state = Session(ready: true, token: token);
  }

  Future<void> signOut() async {
    try {
      await _storage.delete(key: _tokenKey);
    } catch (_) {}
    state = const Session(ready: true);
  }
}

final sessionProvider = NotifierProvider<SessionNotifier, Session>(SessionNotifier.new);

final apiProvider = Provider<ApiClient>((ref) {
  final session = ref.watch(sessionProvider);
  return ApiClient(
    baseUrl: apiBaseUrl(),
    token: session.token,
    // A 401 means the token is no longer valid: sign out so the router shows sign-in.
    onUnauthorized: () => ref.read(sessionProvider.notifier).signOut(),
  );
});

// ---- Data ----

final meProvider = FutureProvider<CustomerMe>((ref) async => CustomerMe.fromJson(await ref.watch(apiProvider).get('/me') as Json));

final configProvider = FutureProvider<PublicConfig>((ref) async => PublicConfig.fromJson(await ref.watch(apiProvider).get('/config') as Json));

final citiesProvider = FutureProvider<List<City>>((ref) async {
  final list = await ref.watch(apiProvider).get('/cities') as List;
  return list.map((e) => City.fromJson(e as Json)).toList();
});

final routesProvider = FutureProvider<List<RouteRef>>((ref) async {
  final list = await ref.watch(apiProvider).get('/routes') as List;
  return list.map((e) => RouteRef.fromJson(e as Json)).toList();
});

typedef SearchQuery = ({String fromCityId, String toCityId, String date, int seats});

final searchProvider = FutureProvider.autoDispose.family<SearchResult, SearchQuery>((ref, q) async {
  final j = await ref.watch(apiProvider).get('/rides/search', query: {'fromCityId': q.fromCityId, 'toCityId': q.toCityId, 'date': q.date, 'seats': q.seats});
  return SearchResult.fromJson(j as Json);
});

final rideProvider = FutureProvider.autoDispose.family<BookableRide, String>((ref, id) async => BookableRide.fromJson(await ref.watch(apiProvider).get('/rides/$id') as Json));

/// "upcoming", "past" or "cancelled"
final bookingsProvider = FutureProvider.family<List<BookingSummary>, String>((ref, tab) async {
  final j = await ref.watch(apiProvider).get('/bookings', query: {'tab': tab, 'limit': 50}) as Json;
  return (j['items'] as List).map((e) => BookingSummary.fromJson(e as Json)).toList();
});

final ticketProvider = FutureProvider.autoDispose.family<Ticket, String>((ref, id) async => Ticket.fromJson(await ref.watch(apiProvider).get('/bookings/$id') as Json));

final vehicleTypesProvider = FutureProvider<List<VehicleType>>((ref) async {
  final list = await ref.watch(apiProvider).get('/vehicle-types') as List;
  return list.map((e) => VehicleType.fromJson(e as Json)).toList();
});

// ---- Phase 2: places chosen on Shared Ride or One-way Drop, shared by the tabs ----

class TripPlaces {
  const TripPlaces({this.fromId, this.toId});
  final String? fromId, toId;

  /// Both places chosen (a request needs both).
  bool get complete => fromId != null && toId != null;
}

class TripPlacesNotifier extends Notifier<TripPlaces> {
  @override
  TripPlaces build() => const TripPlaces();

  void set({String? fromId, String? toId}) => state = TripPlaces(fromId: fromId, toId: toId);
  void setFrom(String? id) => state = TripPlaces(fromId: id, toId: state.toId);
  void setTo(String? id) => state = TripPlaces(fromId: state.fromId, toId: id);
}

final tripPlacesProvider = NotifierProvider<TripPlacesNotifier, TripPlaces>(TripPlacesNotifier.new);

/// Pickup date and travellers handed from search results to the One-way Drop tab ("Book a full car").
/// The form takes them once and clears this.
typedef DropPrefill = ({String date, int travellers});

class DropPrefillNotifier extends Notifier<DropPrefill?> {
  @override
  DropPrefill? build() => null;
  void set(DropPrefill? v) => state = v;
}

final dropPrefillProvider = NotifierProvider<DropPrefillNotifier, DropPrefill?>(DropPrefillNotifier.new);

/// "active" or "past" (past includes cancelled and expired).
final requestsProvider = FutureProvider.family<List<TripRequestView>, String>((ref, tab) async {
  final j = await ref.watch(apiProvider).get('/requests', query: {'tab': tab, 'limit': 50}) as Json;
  return (j['items'] as List).map((e) => TripRequestView.fromJson(e as Json)).toList();
});

final requestProvider = FutureProvider.autoDispose.family<TripRequestView, String>(
  (ref, id) async => TripRequestView.fromJson(await ref.watch(apiProvider).get('/requests/$id') as Json),
);

void refreshRequests(WidgetRef ref, {String? requestId}) {
  ref.invalidate(requestsProvider);
  if (requestId != null) ref.invalidate(requestProvider(requestId));
}

/// After a booking is created, paid or cancelled, refresh everything that shows it.
void refreshBookings(WidgetRef ref, {String? bookingId}) {
  ref.invalidate(bookingsProvider);
  if (bookingId != null) ref.invalidate(ticketProvider(bookingId));
}

// ---- Rental: drivers' listed cars ----

typedef RentalCarsQuery = ({String cityId, String departureAt, int days, int travellers});

/// One-way Drop price per car type on a route (vehicleTypeId → trip price), from the route's fare ranges.
final oneWayFaresProvider = FutureProvider.autoDispose.family<Map<String, int>, ({String fromCityId, String toCityId})>((ref, q) async {
  final j = await ref.watch(apiProvider).get('/one-way-fares', query: {'fromCityId': q.fromCityId, 'toCityId': q.toCityId}) as Json;
  return {for (final e in (j['items'] as List).cast<Json>()) e['vehicleTypeId'] as String: e['total'] as int};
});

/// Listed cars free for the whole rental, with the price for those days.
final rentalCarsProvider = FutureProvider.autoDispose.family<List<RentalCar>, RentalCarsQuery>((ref, q) async {
  final j = await ref.watch(apiProvider).get('/rental-cars', query: {'cityId': q.cityId, 'departureAt': q.departureAt, 'days': q.days, 'travellers': q.travellers}) as Json;
  return (j['items'] as List).map((e) => RentalCar.fromJson(e as Json)).toList();
});

/// Unread messages from the driver on a rental (for the badge on the trip screen).
final unreadMessagesProvider = FutureProvider.autoDispose.family<int, String>((ref, id) async {
  final j = await ref.watch(apiProvider).get('/requests/$id/messages/unread') as Json;
  return j['count'] as int;
});
