// Bottom tabs: Shared Ride, Car Drop, Rental (only once From and To are chosen), Bookings, Account.
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:primecabs_ui/primecabs_ui.dart';

import '../app_state.dart';

/// Branch numbers in the router's StatefulShellRoute.
const _shared = 0, _carDrop = 1, _rental = 2, _bookings = 3, _account = 4;

class CustomerShell extends ConsumerStatefulWidget {
  const CustomerShell({super.key, required this.shell});
  final StatefulNavigationShell shell;
  @override
  ConsumerState<CustomerShell> createState() => _CustomerShellState();
}

class _CustomerShellState extends ConsumerState<CustomerShell> {
  /// The Rental tab is marked "New" for a few seconds after it appears, or until opened.
  bool _highlight = false;
  Timer? _highlightTimer;

  @override
  void dispose() {
    _highlightTimer?.cancel();
    super.dispose();
  }

  void _onPlacesChanged(TripPlaces? before, TripPlaces now) {
    final was = before?.complete ?? false;
    if (!was && now.complete) {
      setState(() => _highlight = true);
      _highlightTimer?.cancel();
      _highlightTimer = Timer(const Duration(seconds: 6), () {
        if (mounted) setState(() => _highlight = false);
      });
    }
    // A place was cleared while on Rental: back to Shared Ride.
    if (was && !now.complete && widget.shell.currentIndex == _rental) widget.shell.goBranch(_shared);
  }

  @override
  Widget build(BuildContext context) {
    ref.listen(tripPlacesProvider, _onPlacesChanged);
    final showRental = ref.watch(tripPlacesProvider).complete;
    final branches = [_shared, _carDrop, if (showRental) _rental, _bookings, _account];
    final current = widget.shell.currentIndex;
    final selected = branches.indexOf(current).clamp(0, branches.length - 1);

    Widget rentalIcon(IconData icon) => _highlight
        ? Badge(label: const Text('New'), backgroundColor: Brand.teal, textColor: Brand.onTeal, child: Icon(icon))
        : Icon(icon);

    return Scaffold(
      body: widget.shell,
      bottomNavigationBar: NavigationBar(
        selectedIndex: selected,
        labelBehavior: NavigationDestinationLabelBehavior.alwaysShow,
        onDestinationSelected: (i) {
          final b = branches[i];
          if (b == _rental) setState(() => _highlight = false);
          widget.shell.goBranch(b, initialLocation: b == current);
        },
        destinations: [
          const NavigationDestination(icon: Icon(Icons.people_outline), selectedIcon: Icon(Icons.people), label: 'Shared Ride'),
          const NavigationDestination(icon: Icon(Icons.directions_car_outlined), selectedIcon: Icon(Icons.directions_car), label: 'Car Drop'),
          if (showRental)
            NavigationDestination(icon: rentalIcon(Icons.luggage_outlined), selectedIcon: rentalIcon(Icons.luggage), label: 'Rental'),
          const NavigationDestination(icon: Icon(Icons.confirmation_number_outlined), selectedIcon: Icon(Icons.confirmation_number), label: 'Bookings'),
          const NavigationDestination(icon: Icon(Icons.person_outline), selectedIcon: Icon(Icons.person), label: 'Account'),
        ],
      ),
    );
  }
}
