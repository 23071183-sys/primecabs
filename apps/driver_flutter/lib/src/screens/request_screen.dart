// One trip request: accept it (first driver wins), then the customer, start and end codes, or cancel.
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:primecabs_core/primecabs_core.dart';
import 'package:primecabs_ui/primecabs_ui.dart';

import '../app_state.dart';
import '../router.dart';
import '../widgets/call.dart';
import 'requests_screen.dart';

class DriverRequestScreen extends ConsumerStatefulWidget {
  const DriverRequestScreen({super.key, required this.requestId});
  final String requestId;
  @override
  ConsumerState<DriverRequestScreen> createState() => _DriverRequestScreenState();
}

class _DriverRequestScreenState extends ConsumerState<DriverRequestScreen> {
  String? _vehicleId;
  bool _accepting = false;

  Future<void> _accept(DriverRequest r) async {
    final vehicleId = _vehicleId ?? r.eligibleVehicles.firstOrNull?.id;
    if (vehicleId == null) return;
    final ok = await showPcSheet<bool>(
      context,
      title: 'Accept this trip?',
      builder: (_) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Txt.body('${r.from} → ${r.destination}, ${dateTime(r.departureAt)}.'),
          const SizedBox(height: 8),
          const Txt.small(
            "Once you accept, the customer is told you're coming and gets your name, phone and car. "
            'Cancelling later gives them all their money back and can lead to a fine.',
          ),
        ],
      ),
      footer: (ctx) => Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Btn('Accept trip', icon: Icons.check, onPressed: () => Navigator.pop(ctx, true)),
          const SizedBox(height: 8),
          Btn('Not now', kind: BtnKind.ghost, onPressed: () => Navigator.pop(ctx, false)),
        ],
      ),
    );
    if (ok != true) return;
    setState(() => _accepting = true);
    try {
      await ref.read(apiProvider).post('/driver/requests/${r.id}/accept', {'vehicleId': vehicleId});
      refreshRequests(ref, requestId: r.id);
      if (mounted) toast(context, 'Trip accepted. The customer has been told.');
    } on ApiError catch (e) {
      if (!mounted) return;
      refreshRequests(ref, requestId: r.id);
      if (e.code == 'REQUEST_TAKEN' || e.status == 404) {
        toast(context, 'Another driver took this request first.', error: true);
        goBack(context, '/requests');
      } else {
        toast(context, e.message, error: true);
      }
    } finally {
      if (mounted) setState(() => _accepting = false);
    }
  }

  Future<void> _code(DriverRequest r, {required bool start}) async {
    final done = await showPcSheet<bool>(
      context,
      title: start ? 'Start the trip' : 'End the trip',
      builder: (_) => _CodeSheet(request: r, start: start),
    );
    if (done != true) return;
    refreshRequests(ref, requestId: r.id);
    if (mounted) toast(context, start ? 'Trip started' : 'Trip completed. Thank you!');
  }

  Future<void> _cancel(DriverRequest r) async {
    final done = await showPcSheet<bool>(
      context,
      title: 'Cancel this trip?',
      builder: (_) => _CancelSheet(request: r),
    );
    if (done != true) return;
    refreshRequests(ref, requestId: r.id);
    if (mounted) toast(context, 'Trip cancelled. The customer is refunded in full.');
  }

  @override
  Widget build(BuildContext context) {
    final req = ref.watch(driverRequestProvider(widget.requestId));
    // A fleet driver's owner is paid for the trip: the driver sees what to collect, not the split.
    final fleet = ref.watch(meProvider).value?.isFleet ?? false;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Trip request'),
        leading: BackButton(onPressed: () => goBack(context, '/requests')),
      ),
      body: req.when(
        skipLoadingOnReload: true,
        loading: () => const PcScreen(children: [Skeleton(height: 140, radius: 14), Skeleton(height: 160, radius: 14)]),
        error: (e, _) => PcScreen(
          children: [
            ErrorView(
              message: e is ApiError && e.status == 404 ? 'This request is no longer open. Another driver may have taken it.' : errorMessage(e),
              onRetry: () => ref.invalidate(driverRequestProvider(widget.requestId)),
            ),
          ],
        ),
        data: (r) {
          final (label, tone) = requestStatus(r.status);
          final open = r.status == TripRequestStatus.open && !r.mine;
          Widget? footer;
          if (open) {
            footer = Btn(fleet ? 'Accept trip' : 'Accept · earn ${inr(r.driverEarning)}', icon: Icons.check_circle_outline, loading: _accepting, onPressed: r.eligibleVehicles.isEmpty ? null : () => _accept(r));
          } else if (r.mine && r.status == TripRequestStatus.accepted) {
            footer = Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Btn('Start trip', icon: Icons.play_arrow, onPressed: () => _code(r, start: true)),
                const SizedBox(height: 4),
                Btn('Cancel trip', kind: BtnKind.ghost, onPressed: () => _cancel(r)),
              ],
            );
          } else if (r.mine && r.status == TripRequestStatus.started) {
            footer = Btn('End trip', icon: Icons.flag_outlined, onPressed: () => _code(r, start: false));
          }
          return PcScreen(
            onRefresh: () async => ref.refresh(driverRequestProvider(widget.requestId).future).then<void>((_) {}, onError: (_) {}),
            footer: footer,
            children: [
              Row(
                children: [
                  Expanded(child: Txt.small(r.code)),
                  StatusChip(label, tone: tone),
                ],
              ),
              PcCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Txt.label(switch (r.type) {
                      TripRequestType.fullCar => 'One-way Drop · whole car',
                      TripRequestType.rental => 'Rental · ${r.days} day${r.days == 1 ? '' : 's'}, back to ${r.from}',
                      TripRequestType.sharedSeats => 'Shared seats · other seats go on sale',
                    }),
                    const SizedBox(height: 4),
                    Row(
                      children: [
                        Flexible(child: Txt.title(r.from)),
                        const Padding(padding: EdgeInsets.symmetric(horizontal: 6), child: Icon(Icons.arrow_forward, size: 18)),
                        Flexible(child: Txt.title(r.destination)),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Txt.small('Pickup ${dateTime(r.departureAt)}${r.distanceKm == null ? '' : ' · ${r.distanceKm} km'}${r.durationMinutes == null || r.type == TripRequestType.rental ? '' : ' · about ${duration(r.durationMinutes!)}'}'),
                    const SizedBox(height: 8),
                    if (r.vehicleType != null) InfoRow('Car type', r.vehicleType!),
                    InfoRow(r.type == TripRequestType.sharedSeats ? 'Seats' : 'Travellers', '${r.type == TripRequestType.sharedSeats ? r.seats : r.travellers}'),
                    InfoRow('Pickup', r.pickupAddress ?? r.pickupArea),
                    if (r.dropAddress != null) InfoRow('Drop', r.dropAddress!),
                    if (r.notes != null) InfoRow('Note', r.notes!),
                  ],
                ),
              ),
              if (r.mine)
                PcCard(
                  child: Row(
                    children: [
                      CircleAvatar(
                        backgroundColor: Brand.navy,
                        child: Text(initials(r.customerName), style: const TextStyle(color: Colors.white)),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Txt.strong(r.customerName ?? 'Customer'),
                          if (r.customerPhone != null)
                            Txt.small(phone(r.customerPhone))
                          else if (r.status == TripRequestStatus.awaitingPayment)
                            const Txt.small('Phone and address once the customer pays'),
                        ]),
                      ),
                      if (r.customerPhone != null)
                        IconButton.filledTonal(tooltip: 'Call customer', icon: const Icon(Icons.call), onPressed: () => callNumber(r.customerPhone!)),
                    ],
                  ),
                )
              else if (open)
                const PcBanner(body: "You'll see the customer's name, phone and exact address after you accept."),
              // Rentals have a chat with the customer, open until a few days after the trip.
              if (r.mine &&
                  r.type == TripRequestType.rental &&
                  const [TripRequestStatus.accepted, TripRequestStatus.started, TripRequestStatus.completed].contains(r.status))
                _ChatButton(requestId: r.id, customerName: r.customerName),
              if (r.status == TripRequestStatus.cancelled || r.status == TripRequestStatus.expired)
                const PcBanner(tone: Tone.neutral, body: 'This trip did not happen. There is nothing to collect, and the customer got their money back.')
              else
                PcCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const Txt.strong('Money'),
                      const SizedBox(height: 4),
                      InfoRow('Trip price', inr(r.total)),
                      InfoRow('Paid online by the customer', inr(r.advancePaidOnline)),
                      InfoRow('Collect on the trip', inr(r.collectFromCustomer), strong: true),
                      // The price includes GST (PrimeCabs files it); show it so price - GST - fee = earning adds up.
                      if (!fleet) ...[
                        if (r.commission != null && r.driverEarning != null && r.total - r.commission! - r.driverEarning! > 0) InfoRow('GST', inr(r.total - r.commission! - r.driverEarning!)),
                        if (r.commission != null) InfoRow('PrimeCabs fee', inr(r.commission)),
                        Divider(height: 16, color: context.pc.border),
                        InfoRow('You earn', inr(r.driverEarning), strong: true, valueColor: Brand.tealDark),
                      ],
                      if (r.extraKmRate != null) ...[
                        const SizedBox(height: 4),
                        Txt.caption('Includes ${r.billableKm} km. Extra km beyond that: collect ${inr(r.extraKmRate)}/km from the customer (check the odometer at start and end).'),
                      ],
                    ],
                  ),
                ),
              if (open && r.eligibleVehicles.length > 1)
                PcChoice<String>(
                  label: 'Car you will use',
                  value: _vehicleId ?? r.eligibleVehicles.first.id,
                  onChanged: (v) => setState(() => _vehicleId = v),
                  options: [for (final v in r.eligibleVehicles) ChoiceOption(v.id, v.registrationNo, hint: v.name)],
                )
              else if (open && r.eligibleVehicles.length == 1)
                Txt.small('You will use ${r.eligibleVehicles.first.name} (${r.eligibleVehicles.first.registrationNo}).'),
              if (r.mine && r.status == TripRequestStatus.accepted) const Txt.small('At pickup, ask the customer for their 4-digit pickup code. You can start up to 2 hours before pickup.'),
            ],
          );
        },
      ),
    );
  }
}

class _ChatButton extends ConsumerWidget {
  const _ChatButton({required this.requestId, this.customerName});
  final String requestId;
  final String? customerName;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final unread = ref.watch(unreadMessagesProvider(requestId)).value ?? 0;
    final first = customerName?.split(' ').first ?? 'the customer';
    return PcCard(
      padding: EdgeInsets.zero,
      child: ListRow(
        icon: Icons.chat_bubble_outline,
        title: 'Message $first',
        subtitle: unread > 0 ? '$unread new message${unread == 1 ? '' : 's'}' : 'Pickup details, stops and plans',
        trailing: unread > 0 ? Badge(label: Text('$unread'), backgroundColor: Brand.teal, textColor: Brand.navy) : null,
        onTap: () async {
          await context.push('/request/$requestId/chat', extra: customerName);
          ref.invalidate(unreadMessagesProvider(requestId));
        },
      ),
    );
  }
}

class _CodeSheet extends ConsumerStatefulWidget {
  const _CodeSheet({required this.request, required this.start});
  final DriverRequest request;
  final bool start;
  @override
  ConsumerState<_CodeSheet> createState() => _CodeSheetState();
}

class _CodeSheetState extends ConsumerState<_CodeSheet> {
  final _code = TextEditingController();
  String? _error;
  bool _busy = false;

  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_code.text.length != 4 || _busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(apiProvider).post('/driver/requests/${widget.request.id}/${widget.start ? 'start' : 'complete'}', {'otp': _code.text});
      if (mounted) Navigator.of(context).pop(true);
    } on ApiError catch (e) {
      _code.clear();
      setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.pc;
    final name = widget.request.customerName?.split(' ').first ?? 'the customer';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Txt.body('Ask $name for the ${widget.start ? 'pickup' : 'drop'} code in their app.'),
        if (!widget.start && widget.request.collectFromCustomer > 0) ...[
          const SizedBox(height: 8),
          PcBanner(tone: Tone.warning, body: 'Collect ${inr(widget.request.collectFromCustomer)}${widget.request.extraKmRate != null ? ' plus any extra km' : ''} before ending the trip.'),
        ],
        const SizedBox(height: 16),
        CodeInput(length: 4, controller: _code, error: _error != null, onChanged: (_) => setState(() => _error = null), onCompleted: (_) => _submit()),
        if (_error != null)
          Padding(
            padding: const EdgeInsets.only(top: 10),
            child: Text(
              _error!,
              textAlign: TextAlign.center,
              style: TextStyle(color: c.danger, fontSize: 13),
            ),
          ),
        const SizedBox(height: 16),
        ListenableBuilder(
          listenable: _code,
          builder: (_, _) => Btn(widget.start ? 'Start trip' : 'End trip', loading: _busy, onPressed: _code.text.length == 4 ? _submit : null),
        ),
      ],
    );
  }
}

class _CancelSheet extends ConsumerStatefulWidget {
  const _CancelSheet({required this.request});
  final DriverRequest request;
  @override
  ConsumerState<_CancelSheet> createState() => _CancelSheetState();
}

class _CancelSheetState extends ConsumerState<_CancelSheet> {
  final _reason = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(apiProvider).post('/driver/requests/${widget.request.id}/cancel', {'reason': _reason.text.trim()});
      if (mounted) Navigator.of(context).pop(true);
    } on ApiError catch (e) {
      setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const PcBanner(tone: Tone.warning, body: "The customer gets all their money back and is told you can't come. Repeated cancellations can lead to a fine."),
        const SizedBox(height: 16),
        PcField(label: 'Reason', controller: _reason, placeholder: 'For example: car needs repair', maxLength: 300, maxLines: 3, onChanged: (_) => setState(() {})),
        if (_error != null) ...[const SizedBox(height: 10), PcBanner(tone: Tone.danger, body: _error!)],
        const SizedBox(height: 16),
        Btn('Cancel trip', kind: BtnKind.danger, loading: _busy, onPressed: _reason.text.trim().length >= 3 ? _submit : null),
        const SizedBox(height: 6),
        Btn('Keep trip', kind: BtnKind.ghost, onPressed: () => Navigator.of(context).pop()),
      ],
    );
  }
}
