// From and To on a white card (Shared Ride, One-way Drop, Rental), and the city picker sheet.
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:primecabs_core/primecabs_core.dart';
import 'package:primecabs_ui/primecabs_ui.dart';

import '../app_state.dart';

bool hasRoute(List<RouteRef> routes, String? from, String? to) => routes.any((r) => r.fromCityId == from && r.toCityId == to);

/// Starts From at the hub city when nothing is chosen yet (after this frame: providers can't change during build).
void defaultHubFrom(WidgetRef ref, List<City> cities) {
  if (ref.read(tripPlacesProvider).fromId != null || cities.isEmpty) return;
  final hub = cities.firstWhere((c) => c.isHub, orElse: () => cities.first).id;
  WidgetsBinding.instance.addPostFrameCallback((_) {
    if (ref.read(tripPlacesProvider).fromId == null) ref.read(tripPlacesProvider.notifier).setFrom(hub);
  });
}

/// Picks From or To (only towns with a route) and saves it for all tabs.
/// [keepTo] (Rental): changing the start keeps the destination, so the Rental tab stays.
Future<void> pickTripPlace(BuildContext context, WidgetRef ref, {required bool from, required List<City> cities, required List<RouteRef> routes, bool keepTo = false}) async {
  final places = ref.read(tripPlacesProvider);
  final options = from
      ? cities.where((c) => routes.any((r) => r.fromCityId == c.id)).toList()
      : cities.where((c) => places.fromId == null ? routes.any((r) => r.toCityId == c.id) : hasRoute(routes, places.fromId, c.id)).toList();
  final picked = await pickCityFrom(context, title: from ? 'Leaving from' : 'Going to', options: options, selectedId: from ? places.fromId : places.toId);
  if (picked == null) return;
  final n = ref.read(tripPlacesProvider.notifier);
  if (from) {
    n.set(fromId: picked, toId: keepTo || hasRoute(routes, picked, places.toId) ? places.toId : null);
  } else {
    n.setTo(picked);
  }
}

void swapTripPlaces(BuildContext context, WidgetRef ref, List<RouteRef> routes) {
  final p = ref.read(tripPlacesProvider);
  if (!hasRoute(routes, p.toId, p.fromId)) {
    toast(context, 'There is no route in that direction yet', error: true);
    return;
  }
  ref.read(tripPlacesProvider.notifier).set(fromId: p.toId, toId: p.fromId);
}

/// Lets the customer pick a town. [options] are the towns that make sense here (with a route).
Future<String?> pickCityFrom(BuildContext context, {required String title, required List<City> options, String? selectedId, String empty = 'No routes from this town yet.'}) {
  return showPcSheet<String>(
    context,
    title: title,
    builder: (ctx) => Column(children: [
      for (final c in options)
        ListRow(
          icon: c.isHub ? Icons.location_city : Icons.place_outlined,
          title: c.name,
          subtitle: c.isHub ? 'Hub city' : null,
          trailing: selectedId == c.id ? const Icon(Icons.check, color: Brand.teal) : null,
          onTap: () => Navigator.pop(ctx, c.id),
        ),
      if (options.isEmpty) Padding(padding: const EdgeInsets.all(16), child: Txt.small(empty)),
    ]),
  );
}
class FromToCard extends StatelessWidget {
  const FromToCard({super.key, required this.from, required this.to, required this.onFrom, required this.onTo, required this.onSwap, required this.toError, required this.loading});
  final String? from, to;
  final VoidCallback onFrom, onTo;
  final VoidCallback? onSwap;
  final bool toError, loading;

  @override
  Widget build(BuildContext context) {
    final c = context.pc;
    Widget row(String label, String? value, String empty, IconData icon, VoidCallback onTap, {bool error = false}) => InkWell(
          onTap: loading ? null : onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
            child: Row(children: [
              Icon(icon, color: Brand.tealDark, size: 22),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Txt.caption(label),
                  Text(
                    value ?? (loading ? 'Loading…' : empty),
                    style: TextStyle(fontSize: 17, fontWeight: value == null ? FontWeight.w400 : FontWeight.w600, color: error ? c.danger : (value == null ? c.textMuted : c.text)),
                  ),
                ]),
              ),
            ]),
          ),
        );
    return Material(
      color: c.card,
      borderRadius: BorderRadius.circular(14),
      clipBehavior: Clip.antiAlias,
      child: Stack(children: [
        Column(children: [
          row('From', from, 'Choose a town', Icons.trip_origin, onFrom),
          Divider(height: 1, indent: 50, color: c.border),
          row('To', to, 'Choose where you are going', Icons.place, onTo, error: toError),
        ]),
        Positioned(
          right: 12,
          top: 0,
          bottom: 0,
          child: Center(
            child: Semantics(
              button: true,
              label: 'Swap From and To',
              child: Material(
                color: c.cardMuted,
                shape: CircleBorder(side: BorderSide(color: c.border)),
                child: IconButton(onPressed: onSwap, icon: const Icon(Icons.swap_vert), color: Brand.navy, tooltip: 'Swap'),
              ),
            ),
          ),
        ),
      ]),
    );
  }
}
