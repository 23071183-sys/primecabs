// Requests tab: open One-way Drop, Rental and shared-seat requests for the driver's city
// (first to accept gets the trip), and the requests this driver has accepted.
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:primecabs_core/primecabs_core.dart';
import 'package:primecabs_ui/primecabs_ui.dart';

import '../app_state.dart';

(String, Tone) requestStatus(TripRequestStatus s) => switch (s) {
  TripRequestStatus.open => ('Open', Tone.info),
  TripRequestStatus.accepted => ('Accepted', Tone.success),
  TripRequestStatus.started => ('On trip', Tone.info),
  TripRequestStatus.completed => ('Completed', Tone.neutral),
  TripRequestStatus.cancelled => ('Cancelled', Tone.danger),
  TripRequestStatus.expired => ('Closed', Tone.neutral),
  TripRequestStatus.awaitingPayment => ('Not paid', Tone.neutral),
};

class RequestsScreen extends ConsumerStatefulWidget {
  const RequestsScreen({super.key});
  @override
  ConsumerState<RequestsScreen> createState() => _RequestsScreenState();
}

class _RequestsScreenState extends ConsumerState<RequestsScreen> {
  String _tab = 'open';
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    // New requests arrive all the time; check every 30 seconds while this tab is open.
    _poll = Timer.periodic(const Duration(seconds: 30), (_) {
      if (_tab == 'open') ref.invalidate(openRequestsProvider);
    });
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final list = _tab == 'open' ? ref.watch(openRequestsProvider) : ref.watch(myRequestsProvider(_tab));
    final open = ref.watch(openRequestsProvider).value?.length;
    return Scaffold(
      appBar: AppBar(title: const Text('Requests')),
      body: PcScreen(
        onRefresh: () async {
          refreshRequests(ref);
          await (_tab == 'open' ? ref.read(openRequestsProvider.future) : ref.read(myRequestsProvider(_tab).future)).then<void>((_) {}, onError: (_) {});
        },
        children: [
          PcChoice<String>(
            value: _tab,
            onChanged: (v) => setState(() => _tab = v),
            options: [ChoiceOption('open', open == null || open == 0 ? 'Open' : 'Open ($open)'), const ChoiceOption('upcoming', 'Accepted'), const ChoiceOption('past', 'Past')],
          ),
          if (_tab == 'open') const Txt.small('Customers in your city asking for a car. Prices are fixed. The first driver to accept gets the trip.'),
          ...list.when(
            skipLoadingOnReload: true,
            loading: () => [for (var i = 0; i < 3; i++) const Skeleton(height: 130, radius: 14)],
            error: (e, _) => [ErrorView(message: errorMessage(e), onRetry: () => refreshRequests(ref))],
            data: (items) => items.isEmpty
                ? [
                    EmptyView(
                      icon: Icons.inbox_outlined,
                      title: switch (_tab) {
                        'open' => 'No open requests',
                        'upcoming' => 'No accepted trips',
                        _ => 'No past trips yet',
                      },
                      body: _tab == 'open' ? 'Requests for your city and car type show up here. Pull down to check again.' : null,
                    ),
                  ]
                : [for (final r in items) RequestCard(request: r, fleet: ref.watch(meProvider).value?.isFleet ?? false)],
          ),
        ],
      ),
    );
  }
}

class RequestCard extends StatelessWidget {
  const RequestCard({super.key, required this.request, this.fleet = false});
  final DriverRequest request;

  /// A fleet driver: shows the trip price instead of what the driver earns (their owner is paid).
  final bool fleet;

  @override
  Widget build(BuildContext context) {
    final c = context.pc;
    final r = request;
    final (label, tone) = requestStatus(r.status);
    final what = switch (r.type) {
      TripRequestType.fullCar => 'One-way Drop',
      TripRequestType.rental => 'Rental · ${r.days} day${r.days == 1 ? '' : 's'}',
      TripRequestType.sharedSeats => 'Shared · ${r.seats} seat${r.seats == 1 ? '' : 's'}',
    };
    return PcCard(
      onTap: () => context.push('/request/${r.id}'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Txt.caption(what.toUpperCase()),
                    Row(
                      children: [
                        Flexible(child: Txt.strong(r.from)),
                        Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 6),
                          child: Icon(Icons.arrow_forward, size: 16, color: c.textMuted),
                        ),
                        Flexible(child: Txt.strong(r.destination)),
                      ],
                    ),
                    const SizedBox(height: 2),
                    Txt.small('${dateTime(r.departureAt)}${r.vehicleType == null ? '' : ' · ${r.vehicleType}'}'),
                    if (r.distanceKm != null)
                      Txt.small('${r.distanceKm} km${r.durationMinutes == null || r.type == TripRequestType.rental ? '' : ' · about ${duration(r.durationMinutes!)}'}'),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              StatusChip(label, tone: tone),
            ],
          ),
          const SizedBox(height: 12),
          Divider(height: 1, color: c.border),
          const SizedBox(height: 12),
          if (r.status == TripRequestStatus.cancelled || r.status == TripRequestStatus.expired)
            Txt.small('Trip price ${inr(r.total)} · did not happen, nothing to collect')
          else
            Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: fleet
                        ? [const Txt.caption('Trip price'), Txt.h2(inr(r.total))]
                        : [Txt.caption(r.status == TripRequestStatus.completed ? 'You earned' : 'You earn'), Txt.h2(inr(r.driverEarning))],
                  ),
                ),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Txt.small('Trip price ${inr(r.total)}'),
                    if (r.collectFromCustomer == 0)
                      const Txt.small('Paid online in full')
                    else if (r.status == TripRequestStatus.completed)
                      Txt.small('Collected ${inr(r.collectFromCustomer)} in cash')
                    else
                      Txt.small('Collect ${inr(r.collectFromCustomer)} on the trip', color: c.accentText),
                  ],
                ),
              ],
            ),
        ],
      ),
    );
  }
}
