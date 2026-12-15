// One trip request: pay the advance, wait for a driver, then the driver, car and trip codes.
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:primecabs_core/primecabs_core.dart';
import 'package:primecabs_ui/primecabs_ui.dart';

import '../app_state.dart';
import '../router.dart';
import '../widgets/call.dart';
import 'request_form.dart';

(String, Tone) requestStatus(TripRequestStatus s) => switch (s) {
      TripRequestStatus.awaitingPayment => ('Awaiting payment', Tone.warning),
      TripRequestStatus.open => ('Finding a driver', Tone.info),
      TripRequestStatus.accepted => ('Driver confirmed', Tone.success),
      TripRequestStatus.started => ('On the way', Tone.success),
      TripRequestStatus.completed => ('Completed', Tone.neutral),
      TripRequestStatus.cancelled => ('Cancelled', Tone.danger),
      TripRequestStatus.expired => ('Closed', Tone.neutral),
    };

class RequestScreen extends ConsumerStatefulWidget {
  const RequestScreen({super.key, required this.requestId});
  final String requestId;
  @override
  ConsumerState<RequestScreen> createState() => _RequestScreenState();
}

class _RequestScreenState extends ConsumerState<RequestScreen> {
  Timer? _tick;
  int _seconds = 0;
  bool _paying = false, _cancelling = false;

  @override
  void initState() {
    super.initState();
    // Countdowns every second. Reload every 15 s while the driver can change things:
    // waiting for one, then until the trip ends (the driver enters the pickup and drop codes,
    // which switch the code shown here and finally mark the trip completed).
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      _seconds++;
      final s = ref.read(requestProvider(widget.requestId)).value?.status;
      final live = s == TripRequestStatus.open || s == TripRequestStatus.accepted || s == TripRequestStatus.started;
      if (live && _seconds % 15 == 0) ref.invalidate(requestProvider(widget.requestId));
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _tick?.cancel();
    super.dispose();
  }

  Future<void> _pay(TripRequestView r) async {
    setState(() => _paying = true);
    final api = ref.read(apiProvider);
    try {
      final order = RequestPaymentOrder.fromJson(await api.post('/requests/${r.id}/pay', {}) as Json);
      if (!order.isTest) {
        if (mounted) toast(context, 'Online payment is not switched on yet. Please try again later.', error: true);
        return;
      }
      if (!mounted) return;
      final ok = await showPcSheet<bool>(
        context,
        title: 'Test payment',
        builder: (_) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          const PcBanner(tone: Tone.warning, title: 'Test mode', body: 'No money moves. In the live app, Razorpay opens here for UPI or card.'),
          const SizedBox(height: 12),
          InfoRow('Request', order.requestCode),
          InfoRow('Amount', inr(order.amount), strong: true),
        ]),
        footer: (ctx) => Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Btn('Pay ${inr(order.amount)}', icon: Icons.lock_outline, onPressed: () => Navigator.pop(ctx, true)),
          const SizedBox(height: 8),
          Btn('Cancel', kind: BtnKind.ghost, onPressed: () => Navigator.pop(ctx, false)),
        ]),
      );
      if (ok != true) return;
      final proof = await api.post('/requests/${r.id}/fake-checkout', {'orderId': order.orderId}) as Json;
      final res = await api.post('/requests/${r.id}/verify-payment', proof) as Json;
      refreshRequests(ref, requestId: r.id);
      if (!mounted) return;
      toast(
        context,
        res['outcome'] == 'REFUNDED_TOO_LATE'
            ? 'The request had closed, so your payment is being refunded in full.'
            : (r.isListedCar ? 'Paid. Your car is booked.' : 'Paid. Drivers can see your request now.'),
        error: res['outcome'] == 'REFUNDED_TOO_LATE',
      );
    } on ApiError catch (e) {
      if (!mounted) return;
      toast(context, e.message, error: true);
      refreshRequests(ref, requestId: r.id);
    } finally {
      if (mounted) setState(() => _paying = false);
    }
  }

  Future<void> _cancel(TripRequestView r) async {
    setState(() => _cancelling = true);
    CancelPreview preview;
    try {
      preview = CancelPreview.fromJson(await ref.read(apiProvider).get('/requests/${r.id}/cancel-preview') as Json);
    } on ApiError catch (e) {
      if (mounted) toast(context, e.message, error: true);
      return;
    } finally {
      if (mounted) setState(() => _cancelling = false);
    }
    if (!mounted) return;
    if (!preview.cancellable) {
      toast(context, 'This request can no longer be cancelled', error: true);
      return;
    }
    final paid = r.status != TripRequestStatus.awaitingPayment;
    var busy = false;
    final done = await showPcSheet<bool>(
      context,
      title: 'Cancel this request?',
      builder: (_) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (paid)
          PcCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              InfoRow('You paid', inr(r.price.advanceAmount)),
              InfoRow('Refund (${preview.refundPercent}%)', inr(preview.refundAmount), strong: true, valueColor: preview.refundAmount > 0 ? context.pc.success : null),
              Txt.caption(preview.tierLabel),
            ]),
          )
        else
          const Txt.body("You haven't paid, so nothing is charged."),
        if (paid) ...[
          const SizedBox(height: 12),
          const Txt.small('The refund goes back to the account you paid from, usually within 5 to 7 working days.'),
        ],
      ]),
      footer: (ctx) => StatefulBuilder(
        builder: (ctx, setSheet) => Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Btn('Cancel request', kind: BtnKind.danger, loading: busy, onPressed: () async {
            setSheet(() => busy = true);
            try {
              await ref.read(apiProvider).post('/requests/${r.id}/cancel', {'reason': 'Cancelled by customer'});
              if (ctx.mounted) Navigator.pop(ctx, true);
            } on ApiError catch (e) {
              setSheet(() => busy = false);
              if (ctx.mounted) toast(ctx, e.message, error: true);
            }
          }),
          const SizedBox(height: 8),
          Btn('Keep request', kind: BtnKind.ghost, onPressed: busy ? null : () => Navigator.pop(ctx, false)),
        ]),
      ),
    );
    if (done != true) return;
    refreshRequests(ref, requestId: r.id);
    if (mounted) toast(context, 'Request cancelled');
  }

  @override
  Widget build(BuildContext context) {
    final req = ref.watch(requestProvider(widget.requestId));
    return Scaffold(
      appBar: AppBar(
        title: const Text('Your request'),
        leading: BackButton(onPressed: () => goBack(context, '/bookings')),
      ),
      body: req.when(
        skipLoadingOnReload: true,
        loading: () => const PcScreen(children: [Skeleton(height: 120, radius: 14), Skeleton(height: 200, radius: 14)]),
        error: (e, _) => PcScreen(children: [ErrorView(message: errorMessage(e), onRetry: () => ref.invalidate(requestProvider(widget.requestId)))]),
        data: (r) {
          final now = DateTime.now();
          final awaiting = r.status == TripRequestStatus.awaitingPayment;
          final payLeft = r.paymentDueAt == null ? 0 : r.paymentDueAt!.difference(now).inSeconds;
          final canCancel = awaiting || r.status == TripRequestStatus.open || r.status == TripRequestStatus.accepted;
          return PcScreen(
            onRefresh: () async => ref.refresh(requestProvider(widget.requestId).future).then<void>((_) {}, onError: (_) {}),
            footer: canCancel
                ? Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    if (awaiting && payLeft > 0) ...[
                      Btn('Pay ${inr(r.price.advanceAmount)}', icon: Icons.lock_outline, loading: _paying, onPressed: _cancelling ? null : () => _pay(r)),
                      const SizedBox(height: 4),
                    ],
                    Btn('Cancel request', kind: awaiting ? BtnKind.ghost : BtnKind.danger, loading: _cancelling, onPressed: _paying ? null : () => _cancel(r)),
                  ])
                : null,
            children: [
              _StatusPanel(r: r, now: now),
              _TripCard(r: r),
              if (r.isListedCar && r.driver == null && !r.isCancelledOrExpired)
                PcCard(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [InfoRow('Your car', r.listedCar!), if (r.listedCarDriver != null) InfoRow('Driver', r.listedCarDriver!)])),
              if (r.driver != null && (r.status == TripRequestStatus.accepted || r.status == TripRequestStatus.started)) _DriverCard(driver: r.driver!),
              // Rentals have a chat with the driver, open until a few days after the trip.
              if (r.type == TripRequestType.rental &&
                  const [TripRequestStatus.accepted, TripRequestStatus.started, TripRequestStatus.completed].contains(r.status))
                _ChatButton(requestId: r.id, driverName: r.driver?.name ?? r.listedCarDriver),
              RequestPriceCard(price: r.price, type: r.type, days: r.days, title: 'Price',
                  happened: r.status != TripRequestStatus.cancelled && r.status != TripRequestStatus.expired,
                  advanceLabel: switch (r.status) {
                  TripRequestStatus.awaitingPayment => 'Pay now',
                  TripRequestStatus.cancelled || TripRequestStatus.expired => 'Advance',
                  _ => 'Paid online',
                }),
              for (final x in r.refunds)
                PcBanner(
                  tone: x.status == 'FAILED' ? Tone.warning : Tone.success,
                  title: 'Refund ${inr(x.amount)} (${x.percent}%)',
                  body: switch (x.status) {
                    'PROCESSED' => 'Sent to the account you paid from. It usually shows within 5 to 7 working days.',
                    'FAILED' => "The refund didn't go through yet. Our team will retry it.",
                    _ => 'Being processed.',
                  },
                ),
            ],
          );
        },
      ),
    );
  }
}

class _StatusPanel extends StatelessWidget {
  const _StatusPanel({required this.r, required this.now});
  final TripRequestView r;
  final DateTime now;

  @override
  Widget build(BuildContext context) {
    final c = context.pc;
    final (label, tone) = requestStatus(r.status);
    Widget panel({required IconData icon, required String title, required String body, Widget? trailing, Color? bg, Color? fg}) => Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(color: bg ?? c.cardMuted, borderRadius: BorderRadius.circular(14)),
          child: Row(children: [
            Icon(icon, size: 28, color: fg ?? c.text),
            const SizedBox(width: 12),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Txt.strong(title, color: fg), Txt.small(body, color: fg)])),
            ?trailing,
          ]),
        );
    String left(DateTime? until) => countdown(until == null ? 0 : until.difference(now).inSeconds.clamp(0, 1 << 30));

    final Widget body = switch (r.status) {
      TripRequestStatus.awaitingPayment => (r.paymentDueAt?.isAfter(now) ?? false)
          ? panel(
              icon: Icons.timer_outlined,
              title: r.isListedCar ? 'Pay to book this car' : 'Pay to send your request',
              body: r.isListedCar
                  ? '${r.listedCar} is held for you until then.'
                  : 'Drivers see it once the ${r.price.balanceAmount > 0 ? 'advance is' : 'payment is'} paid.',
              trailing: Text(left(r.paymentDueAt), style: TextStyle(fontSize: 24, fontWeight: FontWeight.w800, color: c.warning)),
              bg: c.warningBg,
              fg: c.warning,
            )
          : panel(icon: Icons.timer_off_outlined, title: "Time's up", body: 'This request closed because it was not paid in time. You were not charged.'),
      TripRequestStatus.open => panel(
          icon: Icons.radar,
          title: 'Finding a driver',
          body: r.type == TripRequestType.rental ? 'Drivers in ${r.from} can see your request.' : 'Drivers in ${r.from} and ${r.destination} can see your request.',
          trailing: Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
            Text(left(r.expiresAt), style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800, fontFeatures: [FontFeature.tabularFigures()])),
            const Txt.caption('left'),
          ]),
          bg: c.primarySoft,
        ),
      TripRequestStatus.accepted => _CodePanel(title: 'Pickup code', body: 'Tell the driver this code when you get in. Don\'t share it before.', code: r.startCode ?? '----'),
      TripRequestStatus.started => _CodePanel(title: 'Drop code', body: 'Tell the driver this code when you reach. ', code: r.endCode ?? '----'),
      TripRequestStatus.completed => panel(icon: Icons.check_circle_outline, title: 'Trip completed', body: 'Thank you for travelling with PrimeCabs.', fg: c.success),
      TripRequestStatus.cancelled => panel(icon: Icons.cancel_outlined, title: label, body: r.cancelReason ?? 'This request was cancelled.', fg: c.danger),
      TripRequestStatus.expired => panel(
          icon: Icons.hourglass_disabled,
          title: r.refunds.isEmpty ? 'Request closed' : 'No driver this time',
          body: r.refunds.isEmpty ? 'It was not paid in time. You were not charged.' : 'No driver accepted in time, so your payment is refunded in full.',
        ),
    };
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [Expanded(child: Txt.small(r.code)), StatusChip(label, tone: tone)]),
      const SizedBox(height: 8),
      body,
    ]);
  }
}

class _CodePanel extends StatelessWidget {
  const _CodePanel({required this.title, required this.body, required this.code});
  final String title, body, code;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(color: Brand.navy, borderRadius: BorderRadius.circular(14)),
      child: Row(children: [
        Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Txt.strong(title, color: Colors.white), Txt.small(body, color: Colors.white70)])),
        Semantics(
          label: '$title ${code.split('').join(' ')}',
          child: Text(code, style: const TextStyle(fontSize: 34, fontWeight: FontWeight.w800, letterSpacing: 6, color: Brand.teal)),
        ),
      ]),
    );
  }
}

class _TripCard extends StatelessWidget {
  const _TripCard({required this.r});
  final TripRequestView r;

  @override
  Widget build(BuildContext context) {
    return PcCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Txt.label(requestTypeLabel(r.type)),
        const SizedBox(height: 4),
        Row(children: [
          Flexible(child: Txt.title(r.from)),
          const Padding(padding: EdgeInsets.symmetric(horizontal: 6), child: Icon(Icons.arrow_forward, size: 18)),
          Flexible(child: Txt.title(r.destination)),
          if (r.type == TripRequestType.rental) ...[
            const Padding(padding: EdgeInsets.symmetric(horizontal: 6), child: Icon(Icons.arrow_forward, size: 18)),
            Flexible(child: Txt.title(r.from)),
          ],
        ]),
        const SizedBox(height: 4),
        Txt.small('Pickup ${dateTime(r.departureAt)}${r.days == null ? '' : ' · ${r.days} day${r.days == 1 ? '' : 's'}'}'),
        const SizedBox(height: 8),
        if (r.vehicleType != null) InfoRow('Car', r.vehicleType!),
        if (r.durationMinutes != null && r.type != TripRequestType.rental)
          InfoRow('Journey time', 'About ${duration(r.durationMinutes!)}${r.distanceKm == null ? '' : ' · ${r.distanceKm} km'}'),
        InfoRow(r.type == TripRequestType.sharedSeats ? 'Seats' : 'Travellers', '${r.type == TripRequestType.sharedSeats ? r.seats : r.travellers}'),
        InfoRow('Pickup', r.pickupAddress),
        if (r.dropAddress != null) InfoRow('Drop', r.dropAddress!),
        if (r.notes != null) InfoRow('Note', r.notes!),
      ]),
    );
  }
}

class _ChatButton extends ConsumerWidget {
  const _ChatButton({required this.requestId, this.driverName});
  final String requestId;
  final String? driverName;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final unread = ref.watch(unreadMessagesProvider(requestId)).value ?? 0;
    final first = driverName?.split(' ').first ?? 'your driver';
    return PcCard(
      padding: EdgeInsets.zero,
      child: ListRow(
        icon: Icons.chat_bubble_outline,
        title: 'Message $first',
        subtitle: unread > 0 ? '$unread new message${unread == 1 ? '' : 's'}' : 'Pickup details, stops and plans',
        trailing: unread > 0 ? Badge(label: Text('$unread'), backgroundColor: Brand.teal, textColor: Brand.navy) : const Icon(Icons.chevron_right),
        onTap: () async {
          await context.push('/request/$requestId/chat', extra: driverName);
          ref.invalidate(unreadMessagesProvider(requestId));
        },
      ),
    );
  }
}

class _DriverCard extends StatelessWidget {
  const _DriverCard({required this.driver});
  final RequestDriver driver;

  @override
  Widget build(BuildContext context) {
    return PcCard(
      child: Row(children: [
        CircleAvatar(backgroundColor: Brand.navy, child: Text(initials(driver.name), style: const TextStyle(color: Colors.white))),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Txt.strong(driver.name ?? 'Your driver'),
            Txt.small('${driver.vehicle} · ${driver.registrationNo}'),
          ]),
        ),
        IconButton.filledTonal(tooltip: 'Call driver', icon: const Icon(Icons.call), onPressed: () => callNumber(driver.phone)),
      ]),
    );
  }
}

/// A request in the Bookings list.
class RequestCard extends StatelessWidget {
  const RequestCard({super.key, required this.request});
  final TripRequestView request;

  @override
  Widget build(BuildContext context) {
    final r = request;
    final (label, tone) = requestStatus(r.status);
    return PcCard(
      onTap: () => context.push('/request/${r.id}'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Txt.caption(requestTypeLabel(r.type).toUpperCase()),
              Row(children: [
                Flexible(child: Txt.strong(r.from)),
                const Padding(padding: EdgeInsets.symmetric(horizontal: 6), child: Icon(Icons.arrow_forward, size: 16)),
                Flexible(child: Txt.strong(r.destination)),
              ]),
              const SizedBox(height: 2),
              Txt.small('${dateTime(r.departureAt)}${r.days == null ? '' : ' · ${r.days} days'}'),
            ]),
          ),
          const SizedBox(width: 8),
          StatusChip(label, tone: tone),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          Expanded(child: Txt.small('${r.code}${r.vehicleType == null ? '' : ' · ${r.vehicleType}'}')),
          Txt.strong(inr(r.price.total)),
        ]),
      ]),
    );
  }
}
