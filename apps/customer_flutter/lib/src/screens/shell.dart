// Bottom tabs: Shared Ride, One-way Drop, Rental, Bookings, Account.
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

class CustomerShell extends StatelessWidget {
  const CustomerShell({super.key, required this.shell});
  final StatefulNavigationShell shell;

  @override
  Widget build(BuildContext context) {
    // Five tabs on a narrow phone: a slightly smaller label so "One-way Drop" stays on one line.
    final narrow = MediaQuery.sizeOf(context).width / 5 < 82;
    final navTheme = NavigationBarTheme.of(context);

    return Scaffold(
      body: shell,
      bottomNavigationBar: NavigationBarTheme(
        data: narrow ? navTheme.copyWith(labelTextStyle: WidgetStateProperty.all(const TextStyle(fontSize: 10.5, fontWeight: FontWeight.w600, letterSpacing: -0.2))) : navTheme,
        child: NavigationBar(
          selectedIndex: shell.currentIndex,
          labelBehavior: NavigationDestinationLabelBehavior.alwaysShow,
          onDestinationSelected: (i) => shell.goBranch(i, initialLocation: i == shell.currentIndex),
          destinations: const [
            NavigationDestination(icon: Icon(Icons.people_outline), selectedIcon: Icon(Icons.people), label: 'Shared Ride'),
            NavigationDestination(icon: Icon(Icons.directions_car_outlined), selectedIcon: Icon(Icons.directions_car), label: 'One\u2011way\u00a0Drop'), // non-breaking, so it never splits over two lines
            NavigationDestination(icon: Icon(Icons.luggage_outlined), selectedIcon: Icon(Icons.luggage), label: 'Rental'),
            NavigationDestination(icon: Icon(Icons.confirmation_number_outlined), selectedIcon: Icon(Icons.confirmation_number), label: 'Bookings'),
            NavigationDestination(icon: Icon(Icons.person_outline), selectedIcon: Icon(Icons.person), label: 'Account'),
          ],
        ),
      ),
    );
  }
}
