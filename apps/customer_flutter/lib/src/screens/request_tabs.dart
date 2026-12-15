// One-way Drop and Rental bottom tabs, and the shared-seats request opened from search results.
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:primecabs_core/primecabs_core.dart';

import '../app_state.dart';
import 'request_form.dart';

AppBar _bar(String title, String subtitle) => AppBar(
      automaticallyImplyLeading: false,
      title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(title),
        Text(subtitle, style: const TextStyle(fontSize: 13, color: Colors.white70)),
      ]),
    );

class CarDropScreen extends StatelessWidget {
  const CarDropScreen({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: _bar('One-way Drop', 'The whole car, just for you'),
        body: const RequestForm(type: TripRequestType.fullCar),
      );
}

class RentalScreen extends StatelessWidget {
  const RentalScreen({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: _bar('Rental', 'Car and driver for your whole trip'),
        body: const RequestForm(type: TripRequestType.rental),
      );
}

/// Opened from search results with that route, date and seats.
class SeatsRequestScreen extends ConsumerStatefulWidget {
  const SeatsRequestScreen({super.key, required this.fromCityId, required this.toCityId, required this.date, required this.seats});
  final String fromCityId, toCityId, date;
  final int seats;
  @override
  ConsumerState<SeatsRequestScreen> createState() => _SeatsRequestScreenState();
}

class _SeatsRequestScreenState extends ConsumerState<SeatsRequestScreen> {
  @override
  void initState() {
    super.initState();
    // The form reads the route from the shared places.
    WidgetsBinding.instance.addPostFrameCallback((_) => ref.read(tripPlacesProvider.notifier).set(fromId: widget.fromCityId, toId: widget.toCityId));
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Request seats')),
        body: RequestForm(type: TripRequestType.sharedSeats, date: widget.date, seats: widget.seats),
      );
}
