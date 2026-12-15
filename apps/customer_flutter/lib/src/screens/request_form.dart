// Phase 2 request form: One-way Drop (whole car, one way), Rental (whole car for days) and
// shared seats when no published ride suits. The price comes from the API as the form fills in.
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:primecabs_core/primecabs_core.dart';
import 'package:primecabs_ui/primecabs_ui.dart';

import '../app_state.dart';
import '../widgets/booking_card.dart';
import '../widgets/date_strip.dart';
import '../widgets/from_to.dart';
import 'profile_screen.dart';

class RequestForm extends ConsumerStatefulWidget {
  const RequestForm({super.key, required this.type, this.date, this.seats});
  final TripRequestType type;

  /// Shared seats start from the search: its date and seats.
  final String? date;
  final int? seats;

  @override
  ConsumerState<RequestForm> createState() => _RequestFormState();
}

class _RequestFormState extends ConsumerState<RequestForm> {
  late String _date = widget.date ?? istDateString(addDays: 1);
  String _time = '09:00';
  String? _vehicleTypeId;
  String? _listingId; // Rental: a driver's listed car, booked directly
  int _travellers = 1;
  late int _seats = widget.seats ?? 1;
  int _days = 2;
  final _pickup = TextEditingController();
  final _drop = TextEditingController();
  final _destination = TextEditingController();
  final _notes = TextEditingController();
  String? _destinationFromCity; // the To town the destination was filled from

  RequestQuote? _quote;
  String? _quoteError;
  bool _quoting = false, _sending = false, _touched = false;
  Timer? _debounce;
  int _quoteSeq = 0;

  bool get _rental => widget.type == TripRequestType.rental;
  bool get _shared => widget.type == TripRequestType.sharedSeats;

  @override
  void initState() {
    super.initState();
    for (final c in [_pickup, _drop, _destination]) {
      c.addListener(_requote);
    }
    _takePrefill(ref.read(dropPrefillProvider));
  }

  /// One-way Drop opened from search results: use that day and number of travellers.
  void _takePrefill(DropPrefill? p) {
    if (p == null || widget.type != TripRequestType.fullCar) return;
    _date = p.date;
    _travellers = p.travellers;
    _requote();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) ref.read(dropPrefillProvider.notifier).set(null);
    });
  }

  @override
  void dispose() {
    _debounce?.cancel();
    for (final c in [_pickup, _drop, _destination, _notes]) {
      c.dispose();
    }
    super.dispose();
  }

  /// The body the API expects, or null while something required is missing.
  Map<String, Object?>? _body({bool forQuote = false}) {
    final p = ref.read(tripPlacesProvider);
    if (p.fromId == null) return null;
    if (!_rental && p.toId == null) return null;
    if (!_shared && _vehicleTypeId == null) return null;
    if (_rental && _destination.text.trim().length < 3) return null;
    // The quote doesn't need addresses; use a placeholder until the customer types one.
    final pickup = _pickup.text.trim().length >= 3 ? _pickup.text.trim() : (forQuote ? 'To be entered' : null);
    if (pickup == null) return null;
    final departureAt = istToUtc(_date, _time).toIso8601String();
    final drop = _drop.text.trim();
    final notes = _notes.text.trim();
    return switch (widget.type) {
      TripRequestType.fullCar => {
          'type': 'FULL_CAR',
          'fromCityId': p.fromId,
          'toCityId': p.toId,
          'vehicleTypeId': _vehicleTypeId,
          'departureAt': departureAt,
          'travellers': _travellers,
          'pickupAddress': pickup,
          if (drop.length >= 3) 'dropAddress': drop,
          if (notes.isNotEmpty) 'notes': notes,
        },
      TripRequestType.rental => {
          'type': 'RENTAL',
          'fromCityId': p.fromId,
          // Linked to the To town only while the destination still names it.
          if (p.toId != null && _destination.text.trim() == _destinationFromCity) 'toCityId': p.toId,
          'destination': _destination.text.trim(),
          'vehicleTypeId': _vehicleTypeId,
          'departureAt': departureAt,
          'days': _days,
          'travellers': _travellers,
          'pickupAddress': pickup,
          if (notes.isNotEmpty) 'notes': notes,
          if (_listingId != null) 'listingId': _listingId,
        },
      TripRequestType.sharedSeats => {
          'type': 'SHARED_SEATS',
          'fromCityId': p.fromId,
          'toCityId': p.toId,
          'departureAt': departureAt,
          'seats': _seats,
          'pickupAddress': pickup,
          if (drop.length >= 3) 'dropAddress': drop,
          if (notes.isNotEmpty) 'notes': notes,
        },
    };
  }

  void _requote() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350), _fetchQuote);
  }

  Future<void> _fetchQuote() async {
    final body = _body(forQuote: true);
    final seq = ++_quoteSeq;
    if (body == null) {
      if (mounted) setState(() { _quote = null; _quoteError = null; _quoting = false; });
      return;
    }
    setState(() => _quoting = true);
    try {
      final q = RequestQuote.fromJson(await ref.read(apiProvider).post('/requests/quote', body) as Json);
      if (mounted && seq == _quoteSeq) setState(() { _quote = q; _quoteError = null; });
    } on ApiError catch (e) {
      if (mounted && seq == _quoteSeq) setState(() { _quote = null; _quoteError = e.message; });
    } finally {
      if (mounted && seq == _quoteSeq) setState(() => _quoting = false);
    }
  }

  Future<void> _pickTime() async {
    final parts = _time.split(':').map(int.parse).toList();
    final picked = await showTimePicker(
      context: context,
      initialTime: TimeOfDay(hour: parts[0], minute: parts[1]),
      helpText: 'Pickup time',
      builder: (ctx, child) => MediaQuery(data: MediaQuery.of(ctx).copyWith(alwaysUse24HourFormat: false), child: child!),
    );
    if (picked == null) return;
    setState(() => _time = '${picked.hour.toString().padLeft(2, '0')}:${picked.minute.toString().padLeft(2, '0')}');
    _requote();
  }

  Future<void> _send() async {
    setState(() => _touched = true);
    final body = _body();
    if (body == null) {
      toast(context, _pickup.text.trim().length < 3 ? 'Enter the pickup address' : 'Fill in the trip details', error: true);
      return;
    }
    // Last step before payment: the customer's own details, the first time they book.
    if (!await ensureProfile(context, ref)) return;
    if (!mounted) return;
    setState(() => _sending = true);
    try {
      final j = await ref.read(apiProvider).post('/requests', body) as Json;
      refreshRequests(ref);
      if (!mounted) return;
      context.push('/request/${j['id']}');
    } on ApiError catch (e) {
      if (!mounted) return;
      if (e.code == 'PROFILE_INCOMPLETE') {
        toast(context, e.message);
        context.push('/profile?checkout=1');
      } else {
        toast(context, e.message, error: true);
      }
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final places = ref.watch(tripPlacesProvider);
    final cities = ref.watch(citiesProvider).value ?? const <City>[];
    final routes = ref.watch(routesProvider).value ?? const <RouteRef>[];
    final config = ref.watch(configProvider).value;
    final types = ref.watch(vehicleTypesProvider).value ?? const <VehicleType>[];
    final rules = config?.requests;
    String? name(String? id) => cities.where((c) => c.id == id).firstOrNull?.name;

    // Requote when the places change on another tab.
    ref.listen(tripPlacesProvider, (_, _) => _requote());
    ref.listen(dropPrefillProvider, (_, p) => setState(() => _takePrefill(p)));
    if (!_shared) defaultHubFrom(ref, cities);

    // Rental: fill the destination from the To town the first time (and when To changes, unless edited).
    if (_rental) {
      final toName = name(places.toId);
      if (toName != null && toName != _destinationFromCity && (_destination.text.isEmpty || _destination.text == _destinationFromCity)) {
        _destinationFromCity = toName;
        WidgetsBinding.instance.addPostFrameCallback((_) => _destination.text = toName);
      }
    }

    // One-way Drop: the price per car type on the chosen route; only car types with a fare there.
    final fullCar = !_rental && !_shared;
    final oneWay = fullCar && places.fromId != null && places.toId != null
        ? ref.watch(oneWayFaresProvider((fromCityId: places.fromId!, toCityId: places.toId!)))
        : null;
    final oneWayFares = oneWay?.value;
    final offered = [
      for (final r in rules?.rates ?? const <RequestRate>[])
        if (types.where((t) => t.code == r.vehicleTypeCode).firstOrNull case final t?)
          if (oneWayFares == null || oneWayFares.containsKey(t.id)) (type: t, rate: r),
    ];
    // The chosen car type has no One-way fare on this route: choose again.
    if (fullCar && oneWayFares != null && _vehicleTypeId != null && !oneWayFares.containsKey(_vehicleTypeId)) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) setState(() => _vehicleTypeId = null);
      });
    }
    // Keep travellers within the chosen car.
    final car = offered.where((o) => o.type.id == _vehicleTypeId).firstOrNull;

    // Rental: drivers' listed cars free for the whole rental (the list follows the town, dates and travellers).
    final carsQuery = _rental && places.fromId != null ? (cityId: places.fromId!, departureAt: istToUtc(_date, _time).toIso8601String(), days: _days, travellers: _travellers) : null;
    final listed = carsQuery == null ? null : ref.watch(rentalCarsProvider(carsQuery));
    final listedCar = listed?.value?.where((x) => x.id == _listingId).firstOrNull;
    // The chosen listed car is no longer free for these dates: go back to choosing.
    if (_listingId != null && listed?.hasValue == true && listedCar == null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        setState(() {
          _listingId = null;
          _vehicleTypeId = null;
        });
        _requote();
      });
    }
    final maxTravellers = listedCar?.seats ?? car?.type.passengerSeats ?? 7;
    if (_travellers > maxTravellers) _travellers = maxTravellers;

    final days = nextDays((config?.bookingHorizonDays ?? 30).clamp(1, 60));
    final timeLabel = time(istToUtc(_date, _time));
    // Approximate journey time on the route, set by PrimeCabs per route (not for rentals: the car stays for days).
    final route = _rental ? null : routes.where((x) => x.fromCityId == places.fromId && x.toCityId == places.toId).firstOrNull;
    final arrival = route == null ? null : time(istToUtc(_date, _time).add(Duration(minutes: route.durationMinutes)));

    return PcScreen(
      footer: Btn(
        _quote == null
            ? (_shared ? 'Request seats' : (_listingId != null ? 'Book this car' : 'Request a car'))
            : _shared
                ? 'Request and pay ${inr(_quote!.price.advanceAmount)}'
                : _listingId != null
                    ? 'Book · pay ${inr(_quote!.price.advanceAmount)} advance'
                    : 'Request · pay ${inr(_quote!.price.advanceAmount)} advance',
        icon: Icons.send_outlined,
        loading: _sending,
        onPressed: _send,
      ),
      children: [
        if (_rental)
          _RentalPlaces(
            fromName: name(places.fromId),
            destination: _destination,
            onFrom: () => pickTripPlace(context, ref, from: true, cities: cities, routes: routes, keepTo: true),
            error: _touched && _destination.text.trim().length < 3,
          )
        else if (_shared)
          PcCard(child: RouteTitle(name(places.fromId) ?? '', name(places.toId) ?? '', big: true))
        else
          FromToCard(
            from: name(places.fromId),
            to: name(places.toId),
            toError: _touched && places.toId == null,
            loading: cities.isEmpty,
            onFrom: () => pickTripPlace(context, ref, from: true, cities: cities, routes: routes),
            onTo: () => pickTripPlace(context, ref, from: false, cities: cities, routes: routes),
            onSwap: places.complete ? () => swapTripPlaces(context, ref, routes) : null,
          ),
        Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          const FieldLabel('Pickup date'),
          DateStrip(
            days: days,
            value: _date,
            onChanged: (d) {
              setState(() => _date = d);
              _requote();
            },
          ),
          const SizedBox(height: 8),
          ListRow(icon: Icons.schedule, title: 'Pickup time', subtitle: timeLabel, onTap: _pickTime),
          if (route != null)
            Padding(
              padding: const EdgeInsets.only(left: 4, top: 4),
              child: Txt.small('Journey time about ${duration(route.durationMinutes)} · arrives around $arrival'),
            ),
        ]),
        if (_rental)
          PcStepper(
            label: 'Days',
            value: _days,
            min: 1,
            max: rules?.maxRentalDays ?? 30,
            hint: 'The car and driver stay with you, including the drive back',
            onChanged: (v) {
              setState(() => _days = v);
              _requote();
            },
          ),
        if (_rental)
          _ListedCars(
            cars: listed,
            selectedId: _listingId,
            days: _days,
            onSelect: (x) {
              setState(() {
                _listingId = x.id;
                _vehicleTypeId = x.vehicleTypeId;
              });
              _requote();
            },
          ),
        if (!_shared) ...[
          Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            FieldLabel(_rental ? 'Or ask all drivers, at PrimeCabs rates' : 'Car type'),
            if (fullCar && oneWayFares != null && oneWayFares.isEmpty)
              const PcBanner(body: 'No cars for One-way Drop on this route yet. Try Shared Ride or Rental.')
            else if (offered.isEmpty)
              const Skeleton(height: 64, radius: 12),
            for (final o in offered)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: _CarOption(
                  name: o.type.name,
                  detail: fullCar
                      ? '${o.type.passengerSeats} travellers${oneWayFares?[o.type.id] == null ? '' : ' · ${inr(oneWayFares![o.type.id])} for the trip'}'
                      : '${o.type.passengerSeats} travellers · ${inr(o.rate.perKm)}/km · ${o.rate.rentalMinKmPerDay} km/day',
                  selected: _listingId == null && o.type.id == _vehicleTypeId,
                  onTap: () {
                    setState(() {
                      _listingId = null;
                      _vehicleTypeId = o.type.id;
                    });
                    _requote();
                  },
                ),
              ),
            if (_touched && _vehicleTypeId == null) Txt.small('Choose a car type', color: context.pc.danger),
          ]),
          PcStepper(label: 'Travellers', value: _travellers, min: 1, max: maxTravellers, onChanged: (v) => setState(() => _travellers = v)),
        ] else
          PcStepper(
            label: 'Seats',
            value: _seats,
            min: 1,
            max: 6,
            onChanged: (v) {
              setState(() => _seats = v);
              _requote();
            },
          ),
        PcField(
          label: 'Pickup address',
          controller: _pickup,
          placeholder: 'House, street, area in ${name(places.fromId) ?? 'your town'}',
          maxLines: 2,
          error: _touched && _pickup.text.trim().length < 3 ? 'Enter where the driver should pick you up' : null,
          textCapitalization: TextCapitalization.sentences,
        ),
        if (!_rental)
          PcField(
            label: 'Drop address (optional)',
            controller: _drop,
            placeholder: 'Where in ${name(places.toId) ?? 'the destination'}',
            maxLines: 2,
            textCapitalization: TextCapitalization.sentences,
          ),
        PcField(label: 'Note for the driver (optional)', controller: _notes, maxLines: 2, maxLength: 500, textCapitalization: TextCapitalization.sentences),
        if (_quoteError != null) PcBanner(tone: Tone.warning, body: _quoteError!),
        if (_quote != null) _PriceCard(quote: _quote!, type: widget.type, days: _days, rules: rules, loading: _quoting),
        if (_quote == null && _quoteError == null) _HowItWorks(type: widget.type, rules: rules, listed: _listingId != null),
      ],
    );
  }
}

class _RentalPlaces extends StatelessWidget {
  const _RentalPlaces({required this.fromName, required this.destination, required this.onFrom, required this.error});
  final String? fromName;
  final TextEditingController destination;
  final VoidCallback onFrom;
  final bool error;

  @override
  Widget build(BuildContext context) {
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      PcCard(
        padding: EdgeInsets.zero,
        child: ListRow(icon: Icons.trip_origin, title: fromName ?? 'Choose a town', subtitle: 'Starting from (drivers from here are asked)', onTap: onFrom),
      ),
      const SizedBox(height: 12),
      PcField(
        label: 'Going to',
        controller: destination,
        placeholder: 'For example Ujjain, or Ujjain and Indore',
        error: error ? 'Enter where you are going' : null,
        textCapitalization: TextCapitalization.words,
      ),
    ]);
  }
}

class _CarOption extends StatelessWidget {
  const _CarOption({required this.name, required this.detail, required this.selected, required this.onTap});
  final String name, detail;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.pc;
    return Semantics(
      selected: selected,
      button: true,
      child: PcCard(
        highlight: selected,
        onTap: onTap,
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        child: Row(children: [
          Icon(Icons.directions_car_filled_outlined, color: selected ? Brand.tealDark : c.textMuted),
          const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Txt.strong(name), Txt.small(detail)])),
          Icon(selected ? Icons.radio_button_checked : Icons.radio_button_off, color: selected ? Brand.tealDark : c.textMuted),
        ]),
      ),
    );
  }
}

class _PriceCard extends StatelessWidget {
  const _PriceCard({required this.quote, required this.type, required this.days, required this.rules, required this.loading});
  final RequestQuote quote;
  final TripRequestType type;
  final int days;
  final RequestRules? rules;
  final bool loading;

  @override
  Widget build(BuildContext context) {
    final p = quote.price;
    return AnimatedOpacity(
      opacity: loading ? 0.5 : 1,
      duration: const Duration(milliseconds: 150),
      child: RequestPriceCard(price: p, type: type, days: days, title: 'Price'),
    );
  }
}

/// Price breakdown for a request: how it's worked out, what's paid now and what's paid to the driver.
class RequestPriceCard extends StatelessWidget {
  const RequestPriceCard({super.key, required this.price, required this.type, this.days, this.title, this.advanceLabel = 'Pay now', this.happened = true});
  final RequestPrice price;

  /// False once the request is cancelled or expired: nothing is paid to the driver then,
  /// so the balance and extra-km lines are left out.
  final bool happened;
  final TripRequestType type;
  final int? days;
  final String? title;

  /// "Pay now" before payment, "Paid online" after.
  final String advanceLabel;

  @override
  Widget build(BuildContext context) {
    final c = context.pc;
    final p = price;
    return PcCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (title != null) ...[Txt.strong(title!), const SizedBox(height: 4)],
        if (type == TripRequestType.sharedSeats)
          InfoRow('Seats', inr(p.kmAmount))
        else if (type == TripRequestType.fullCar && p.ratePerKm == 0)
          // One-way Drop: a fixed fare for the whole car on the route.
          InfoRow('Whole car, one way', inr(p.kmAmount))
        else if (p.ratePerKm == 0 && days != null && days! > 0)
          // A driver's listed car: priced per day.
          InfoRow('$days day${days == 1 ? '' : 's'} × ${inr(p.kmAmount ~/ days!)}', inr(p.kmAmount))
        else
          InfoRow('${p.billableKm} km × ${inr(p.ratePerKm)}', inr(p.kmAmount)),
        if (p.allowanceAmount > 0) InfoRow('Driver allowance${days == null ? '' : ' ($days day${days == 1 ? '' : 's'})'}', inr(p.allowanceAmount)),
        if (!p.gstIncluded) InfoRow('GST', inr(p.gstAmount)),
        Divider(height: 16, color: c.border),
        InfoRow('Trip price', inr(p.total), strong: true),
        if (p.gstIncluded) Txt.caption('Includes ${inr(p.gstAmount)} GST', align: TextAlign.right),
        const SizedBox(height: 8),
        InfoRow(advanceLabel, inr(p.advanceAmount), strong: true, valueColor: Brand.tealDark),
        if (happened && p.balanceAmount > 0) InfoRow('Pay the driver on the trip', inr(p.balanceAmount)),
        if (happened && p.extraKmRate != null) ...[
          const SizedBox(height: 4),
          Txt.caption('Includes ${p.billableKm} km. Extra km are paid to the driver at ${inr(p.extraKmRate)}/km, from the odometer.'),
        ],
      ]),
    );
  }
}

class _HowItWorks extends StatelessWidget {
  const _HowItWorks({required this.type, required this.rules, this.listed = false});
  final TripRequestType type;
  final RequestRules? rules;
  final bool listed;

  @override
  Widget build(BuildContext context) {
    final advance = rules?.advancePercent ?? 20;
    final window = rules?.acceptWindowMinutes ?? 60;
    final who = switch (type) {
      TripRequestType.rental => 'Drivers in your starting town',
      _ => 'Drivers in both towns',
    };
    if (listed) {
      return PcBanner(
        title: 'How booking a car works',
        body: 'Pay $advance% now and the car is yours for those days, with its driver. Pay the rest to the driver on the trip.',
      );
    }
    return PcBanner(
      title: 'How requests work',
      body: type == TripRequestType.sharedSeats
          ? '$who see your request. Pay for your seats now; the first driver to accept takes you, and other travellers can book the remaining seats. '
              'If nobody accepts within $window minutes, you get all your money back.'
          : '$who see your request. Pay $advance% now and the rest to the driver on the trip. '
              'The first driver to accept gets the trip. If nobody accepts within $window minutes, the advance comes back to you.',
    );
  }
}

/// Drivers' cars listed for rental that are free for the whole rental, cheapest first.
class _ListedCars extends StatelessWidget {
  const _ListedCars({required this.cars, required this.selectedId, required this.days, required this.onSelect});
  final AsyncValue<List<RentalCar>>? cars;
  final String? selectedId;
  final int days;
  final ValueChanged<RentalCar> onSelect;

  @override
  Widget build(BuildContext context) {
    final c = context.pc;
    final list = cars;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const FieldLabel('Cars available'),
      if (list == null)
        const Txt.small('Choose your starting town to see cars.')
      else
        ...list.when(
          loading: () => [for (var i = 0; i < 2; i++) const Padding(padding: EdgeInsets.only(bottom: 8), child: Skeleton(height: 96, radius: 14))],
          error: (e, _) => [Txt.small(errorMessage(e), color: c.danger)],
          data: (items) => items.isEmpty
              ? [const Txt.small('No listed cars are free on these dates. Ask all drivers below instead.')]
              : [
                  for (final x in items)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: Semantics(
                        selected: x.id == selectedId,
                        button: true,
                        child: PcCard(
                          highlight: x.id == selectedId,
                          onTap: () => onSelect(x),
                          padding: const EdgeInsets.all(14),
                          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Container(
                              width: 44,
                              height: 44,
                              decoration: BoxDecoration(color: c.primarySoft, borderRadius: BorderRadius.circular(12)),
                              child: const Icon(Icons.directions_car_filled, color: Brand.tealDark),
                            ),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                Txt.strong(x.vehicleName),
                                Txt.small('${x.colour} · ${x.year} · ${x.seats} travellers'),
                                Txt.small('${x.kmPerDay} km/day included${x.driverName == null ? '' : ' · driven by ${x.driverName!.split(' ').first}'}'),
                                if (x.description != null && x.description!.isNotEmpty) Txt.caption(x.description!, color: c.textMuted),
                              ]),
                            ),
                            const SizedBox(width: 8),
                            Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                              Txt.strong(inr(x.ratePerDay)),
                              const Txt.caption('a day'),
                              const SizedBox(height: 4),
                              Txt.caption('${inr(x.total)} for $days day${days == 1 ? '' : 's'}', color: c.textSecondary),
                            ]),
                          ]),
                        ),
                      ),
                    ),
                ],
        ),
    ]);
  }
}
