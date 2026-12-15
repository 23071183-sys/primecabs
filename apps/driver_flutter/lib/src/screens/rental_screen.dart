// Host rental service: the driver lists their car, with themselves driving, for rentals from their
// home city at their own price per day. Customers book a listed car directly; bookings show up in Trips.
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:primecabs_core/primecabs_core.dart';
import 'package:primecabs_ui/primecabs_ui.dart';

import '../app_state.dart';
import '../router.dart';

class RentalListingsScreen extends ConsumerWidget {
  const RentalListingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final listings = ref.watch(rentalListingsProvider);
    final me = ref.watch(meProvider).value;
    final listedIds = listings.value?.map((l) => l.vehicleId).toSet() ?? {};
    final unlisted = me?.approvedVehicles.where((v) => !listedIds.contains(v.id)).toList() ?? [];

    return Scaffold(
      appBar: AppBar(title: const Text('Host rental service')),
      body: PcScreen(
        onRefresh: () => ref.refresh(rentalListingsProvider.future).then<void>((_) {}, onError: (_) {}),
        footer: unlisted.isEmpty ? null : Btn('List a car for rental', icon: Icons.add_circle, onPressed: () => context.push('/rentals/edit')),
        children: [
          Txt.small(
            'Customers in ${me?.homeCityName ?? 'your city'} book your car for whole days, with you driving. '
            'You set the price per day and the km included. Bookings show up in Trips, already confirmed and paid in part.',
          ),
          ...listings.when(
            loading: () => [for (var i = 0; i < 2; i++) const Skeleton(height: 110, radius: 14)],
            error: (e, _) => [ErrorView(message: errorMessage(e), onRetry: () => ref.invalidate(rentalListingsProvider))],
            data: (list) => list.isEmpty
                ? [
                    EmptyView(
                      icon: Icons.car_rental,
                      title: 'No cars listed yet',
                      body: unlisted.isEmpty ? 'You can list a car once it is approved.' : 'List your car to start getting rental bookings.',
                    ),
                  ]
                : [for (final l in list) _ListingCard(listing: l)],
          ),
        ],
      ),
    );
  }
}

class _ListingCard extends ConsumerStatefulWidget {
  const _ListingCard({required this.listing});
  final RentalListing listing;
  @override
  ConsumerState<_ListingCard> createState() => _ListingCardState();
}

class _ListingCardState extends ConsumerState<_ListingCard> {
  bool _busy = false;

  Future<void> _setActive(bool on) async {
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).put('/driver/rental-listings/${widget.listing.id}', {'active': on});
      ref.invalidate(rentalListingsProvider);
      if (mounted) toast(context, on ? 'Your car is open for bookings' : 'Paused: customers won’t see your car');
    } on ApiError catch (e) {
      if (mounted) toast(context, e.message, error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = widget.listing;
    final (label, tone) = l.pausedByAdmin
        ? ('Paused by PrimeCabs', Tone.danger)
        : l.live
            ? ('Open for bookings', Tone.success)
            : ('Paused', Tone.neutral);
    return PcCard(
      onTap: () => context.push('/rentals/edit?id=${l.id}'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Txt.strong(l.vehicleName)),
          StatusChip(label, tone: tone),
        ]),
        Txt.small('${l.vehicleType} · ${l.seats} seats${l.registrationNo == null ? '' : ' · ${l.registrationNo}'}'),
        const SizedBox(height: 8),
        Txt.title('${inr(l.ratePerDay)} a day'),
        Txt.small('${l.kmPerDay} km a day included · ${inr(l.extraKmRate)} per extra km'),
        if (l.pausedByAdmin && l.pauseReason != null) ...[
          const SizedBox(height: 8),
          PcBanner(tone: Tone.danger, body: l.pauseReason!),
        ],
        if (!l.pausedByAdmin)
          Row(children: [
            const Expanded(child: Txt.small('Take bookings')),
            Switch(value: l.active, onChanged: _busy ? null : _setActive),
          ]),
      ]),
    );
  }
}

/// List a car (no id) or edit a listing (?id=).
class RentalListingFormScreen extends ConsumerStatefulWidget {
  const RentalListingFormScreen({super.key, this.listingId});
  final String? listingId;
  @override
  ConsumerState<RentalListingFormScreen> createState() => _RentalListingFormScreenState();
}

class _RentalListingFormScreenState extends ConsumerState<RentalListingFormScreen> {
  final _rate = TextEditingController(), _extra = TextEditingController(), _about = TextEditingController();
  String? _vehicleId;
  int _km = 250;
  bool _filled = false, _touched = false, _busy = false;
  String? _apiError;

  @override
  void dispose() {
    _rate.dispose();
    _extra.dispose();
    _about.dispose();
    super.dispose();
  }

  static String _rupees(int paise) => paise % 100 == 0 ? '${paise ~/ 100}' : (paise / 100).toStringAsFixed(2);

  void _fill(RentalListing l) {
    _filled = true;
    _vehicleId = l.vehicleId;
    _rate.text = _rupees(l.ratePerDay);
    _extra.text = _rupees(l.extraKmRate);
    _about.text = l.description ?? '';
    _km = l.kmPerDay;
  }

  Future<void> _save() async {
    setState(() => _touched = true);
    final rate = paiseFromInput(_rate.text), extra = paiseFromInput(_extra.text);
    if (_vehicleId == null || rate == null || rate < 50000 || extra == null || extra <= 0 || extra > 10000) return;
    setState(() {
      _busy = true;
      _apiError = null;
    });
    final body = {'ratePerDay': rate, 'kmPerDay': _km, 'extraKmRate': extra, 'description': _about.text.trim()};
    try {
      final api = ref.read(apiProvider);
      if (widget.listingId == null) {
        await api.post('/driver/rental-listings', {...body, 'vehicleId': _vehicleId});
      } else {
        await api.put('/driver/rental-listings/${widget.listingId}', body);
      }
      ref.invalidate(rentalListingsProvider);
      if (!mounted) return;
      toast(context, widget.listingId == null ? 'Your car is listed. Customers can book it now.' : 'Listing saved');
      goBack(context, '/rentals');
    } on ApiError catch (e) {
      setState(() => _apiError = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(meProvider).value;
    final listings = ref.watch(rentalListingsProvider).value;
    final editing = widget.listingId == null ? null : listings?.where((l) => l.id == widget.listingId).firstOrNull;
    if (editing != null && !_filled) _fill(editing);
    final c = context.pc;

    final listedIds = listings?.map((l) => l.vehicleId).toSet() ?? {};
    final cars = me?.approvedVehicles.where((v) => editing != null ? v.id == editing.vehicleId : !listedIds.contains(v.id)).toList() ?? [];
    if (_vehicleId == null && cars.length == 1) _vehicleId = cars.first.id;

    final rate = paiseFromInput(_rate.text), extra = paiseFromInput(_extra.text);
    final errors = {
      'car': _vehicleId == null ? 'Choose a car' : null,
      'rate': rate == null || rate < 50000 ? 'Set at least ₹500 a day' : null,
      'extra': extra == null || extra <= 0 ? 'Enter the price per extra km' : (extra > 10000 ? 'That’s more than ₹100 a km' : null),
    };
    String? show(String k) => _touched ? errors[k] : null;

    return Scaffold(
      appBar: AppBar(title: Text(widget.listingId == null ? 'List a car for rental' : 'Edit rental listing')),
      body: PcScreen(
        footer: Btn(widget.listingId == null ? 'List my car' : 'Save', icon: Icons.check, loading: _busy, onPressed: _save),
        children: [
          if (widget.listingId == null || editing == null)
            PcChoice<String>(
              label: 'Car',
              value: _vehicleId,
              error: show('car'),
              onChanged: (v) => setState(() => _vehicleId = v),
              options: [for (final v in cars) ChoiceOption(v.id, '${v.make} ${v.model}', hint: '${v.typeName} · ${v.passengerSeats} seats · ${v.registrationNo}')],
            )
          else
            InfoRow('Car', editing.vehicleName),
          PcField(
            label: 'Price per day',
            controller: _rate,
            prefix: '₹',
            placeholder: '3000',
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[\d.]'))],
            error: show('rate'),
            hint: 'For the car and you driving. Mention below anything that isn\u2019t included, like tolls or parking.',
            onChanged: (_) => setState(() {}),
          ),
          PcStepper(
            label: 'Km included per day',
            value: _km,
            min: 50,
            max: 1000,
            step: 50,
            onChanged: (v) => setState(() => _km = v),
            hint: 'The customer pays extra for km beyond this, straight to you.',
          ),
          PcField(
            label: 'Price per extra km',
            controller: _extra,
            prefix: '₹',
            placeholder: '14',
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[\d.]'))],
            error: show('extra'),
            onChanged: (_) => setState(() {}),
          ),
          PcField(
            label: 'About your car (optional)',
            controller: _about,
            placeholder: 'AC, music system, luggage carrier, languages you speak',
            maxLength: 500,
            maxLines: 3,
          ),
          if (rate != null && rate >= 50000)
            PcCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                const Txt.label('Customers see'),
                const SizedBox(height: 4),
                InfoRow('1 day', inr(rate)),
                InfoRow('3 days', inr(rate * 3)),
                Txt.small('PrimeCabs takes its usual commission from each booking. The customer pays part online when booking and the rest to you.', color: c.textSecondary),
              ]),
            ),
          if (_apiError != null) PcBanner(tone: Tone.danger, body: _apiError!),
        ],
      ),
    );
  }
}
