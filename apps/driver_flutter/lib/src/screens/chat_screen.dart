// Messages with the customer of a rental.
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:primecabs_core/primecabs_core.dart';
import 'package:primecabs_ui/primecabs_ui.dart';

import '../app_state.dart';
import '../router.dart';

class ChatScreen extends ConsumerWidget {
  const ChatScreen({super.key, required this.requestId, this.customerName});
  final String requestId;
  final String? customerName;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final api = ref.watch(apiProvider);
    final name = customerName?.split(' ').first;
    return Scaffold(
      appBar: AppBar(
        title: Text(name == null ? 'Your customer' : 'Chat with $name'),
        leading: BackButton(onPressed: () => goBack(context, '/request/$requestId')),
      ),
      body: PcChat(
        otherName: name ?? 'the customer',
        intro: 'Agree pickup details, stops and plans with the customer here. Ask for the pickup code only at pickup.',
        errorText: errorMessage,
        load: () async {
          final j = await api.get('/driver/requests/$requestId/messages') as Json;
          ref.invalidate(unreadMessagesProvider(requestId));
          return ChatData(
            canSend: j['canSend'] as bool,
            items: [
              for (final m in (j['items'] as List).cast<Json>())
                ChatItem(id: m['id'] as String, mine: m['mine'] as bool, body: m['body'] as String, time: dateTime(m['createdAt'] as String), read: m['readAt'] != null),
            ],
          );
        },
        send: (body) async => api.post('/driver/requests/$requestId/messages', {'body': body}),
      ),
    );
  }
}
