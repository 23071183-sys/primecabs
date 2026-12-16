import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:primecabs_core/primecabs_core.dart';
import 'package:primecabs_ui/primecabs_ui.dart';

import '../app_state.dart';

class EarningsScreen extends ConsumerWidget {
  const EarningsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.pc;
    final summary = ref.watch(earningsProvider);
    // A fleet driver's owner pays them, so they see their finished trips without amounts.
    final fleet = ref.watch(meProvider).value?.fleet;
    final past = ref.watch(ridesProvider('past'));
    final pastRequests = ref.watch(myRequestsProvider('past'));
    // Completed seat rides and completed car requests, newest first.
    final paid = <_Done>[
      for (final r in past.value ?? const <DriverRide>[])
        if (r.status == RideStatus.completed && r.earnings > 0)
          _Done(r.from, r.to, r.departureAt, '${r.seatsSold} seats', r.earnings, '/ride/${r.id}'),
      for (final q in pastRequests.value ?? const <DriverRequest>[])
        if (q.status == TripRequestStatus.completed && (q.driverEarning ?? 0) > 0)
          _Done(q.from, q.destination, q.departureAt, requestTypeLabel(q.type), q.driverEarning!, '/request/${q.id}'),
    ]..sort((a, b) => b.at.compareTo(a.at));

    Widget tile(String label, int? value) => Expanded(
          child: PcCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Txt.small(label),
              const SizedBox(height: 4),
              value == null ? const Skeleton(height: 26, width: 90) : Txt.h2(inr(value)),
            ]),
          ),
        );

    return Scaffold(
      appBar: AppBar(title: Text(fleet != null ? 'Finished trips' : 'Earnings')),
      body: PcScreen(
        onRefresh: () async {
          ref.invalidate(ridesProvider('past'));
          ref.invalidate(myRequestsProvider('past'));
          await ref.refresh(earningsProvider.future).then<void>((_) {}, onError: (_) {}); // errors show on the screen itself
        },
        children: [
          if (fleet != null)
            PcBanner(tone: Tone.info, body: '${fleet.partnerName} pays you for your trips; PrimeCabs pays them.')
          else if (summary.hasError)
            ErrorView(message: errorMessage(summary.error!), onRetry: () => ref.invalidate(earningsProvider))
          else
            Row(children: [tile('Last 7 days', summary.value?.last7Days), const SizedBox(width: 8), tile('Last 30 days', summary.value?.last30Days)]),
          if (summary.value != null && fleet == null)
            PcCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                InfoRow('From confirmed bookings, not yet driven', inr(summary.value!.upcoming), strong: true),
                InfoRow('Seats sold, last 7 days', '${summary.value!.seatsSoldLast7Days}'),
                const SizedBox(height: 6),
                const Txt.caption('Amounts are what you keep after GST and the PrimeCabs fee. PrimeCabs pays completed trips to your bank account or UPI.'),
              ]),
            ),
          const Txt.label('Completed trips'),
          if (past.isLoading || pastRequests.isLoading)
            const Skeleton(height: 64)
          else if (paid.isEmpty)
            const EmptyView(icon: Icons.account_balance_wallet_outlined, title: 'No trips finished yet', body: 'When you finish a trip, it appears here.')
          else
            PcCard(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
              child: Column(children: [
                for (var i = 0; i < paid.length; i++) ...[
                  if (i > 0) const Divider(),
                  InkWell(
                    onTap: () => context.push(paid[i].path),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 12),
                      child: Row(children: [
                        Expanded(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Txt.strong('${paid[i].from} → ${paid[i].to}'),
                            Txt.small('${dayLabel(paid[i].at)} · ${paid[i].detail}'),
                          ]),
                        ),
                        if (fleet == null) Txt.strong(inr(paid[i].earnings), color: c.success) else Icon(Icons.chevron_right, color: c.textMuted),
                      ]),
                    ),
                  ),
                ],
              ]),
            ),
        ],
      ),
    );
  }
}

class _Done {
  const _Done(this.from, this.to, this.at, this.detail, this.earnings, this.path);
  final String from, to, detail, path;
  final DateTime at;
  final int earnings;
}
