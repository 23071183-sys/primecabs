// Chat screen body shared by the customer and driver apps (rental messages).
// It knows nothing about the API: the app passes functions to load and send, and it polls.
import 'dart:async';

import 'package:flutter/material.dart';

import 'theme.dart';
import 'widgets.dart';

class ChatItem {
  const ChatItem({required this.id, required this.mine, required this.body, required this.time, this.read = false});
  final String id, body;

  /// Already formatted for display, e.g. "Tue 16 Dec, 9:05 AM".
  final String time;
  final bool mine, read;
}

class ChatData {
  const ChatData({required this.items, required this.canSend});
  final List<ChatItem> items;
  final bool canSend;
}

class PcChat extends StatefulWidget {
  const PcChat({
    super.key,
    required this.load,
    required this.send,
    required this.otherName,
    this.intro,
    this.errorText,
    this.pollEvery = const Duration(seconds: 5),
  });

  /// Turns a failed load or send into words for the user.
  final String Function(Object error)? errorText;

  final Future<ChatData> Function() load;
  final Future<void> Function(String body) send;

  /// Who the messages go to, e.g. "your driver".
  final String otherName;

  /// Shown above the messages, e.g. what the chat is for.
  final String? intro;
  final Duration pollEvery;

  @override
  State<PcChat> createState() => _PcChatState();
}

class _PcChatState extends State<PcChat> {
  final _text = TextEditingController();
  final _scroll = ScrollController();
  ChatData? _data;
  String? _error;
  bool _sending = false;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _refresh();
    _timer = Timer.periodic(widget.pollEvery, (_) => _refresh());
  }

  @override
  void dispose() {
    _timer?.cancel();
    _text.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _refresh() async {
    try {
      final d = await widget.load();
      if (!mounted) return;
      final grew = d.items.length != (_data?.items.length ?? -1);
      setState(() {
        _data = d;
        _error = null;
      });
      if (grew) _toBottom();
    } catch (e) {
      if (mounted && _data == null) setState(() => _error = widget.errorText?.call(e) ?? e.toString());
    }
  }

  void _toBottom() => WidgetsBinding.instance.addPostFrameCallback((_) {
        if (_scroll.hasClients) _scroll.jumpTo(_scroll.position.maxScrollExtent);
      });

  Future<void> _send() async {
    final body = _text.text.trim();
    if (body.isEmpty || _sending) return;
    setState(() => _sending = true);
    try {
      await widget.send(body);
      _text.clear();
      await _refresh();
    } catch (e) {
      if (mounted) toast(context, widget.errorText?.call(e) ?? e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.pc;
    final d = _data;
    return Column(children: [
      Expanded(
        child: d == null
            ? Center(child: _error != null ? ErrorView(message: _error!, onRetry: _refresh) : const CircularProgressIndicator())
            : ListView(
                controller: _scroll,
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
                children: [
                  if (widget.intro != null) Padding(padding: const EdgeInsets.only(bottom: 12), child: PcBanner(body: widget.intro!)),
                  if (d.items.isEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 40),
                      child: Txt.small('No messages yet. Say hello to ${widget.otherName}.', align: TextAlign.center),
                    ),
                  for (final m in d.items) _Bubble(m: m),
                ],
              ),
      ),
      Container(
        decoration: BoxDecoration(color: c.card, border: Border(top: BorderSide(color: c.border))),
        padding: EdgeInsets.fromLTRB(12, 8, 8, 8 + MediaQuery.of(context).padding.bottom),
        child: d != null && !d.canSend
            ? const Padding(padding: EdgeInsets.all(8), child: Txt.small('This chat has closed.', align: TextAlign.center))
            : Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                Expanded(
                  child: TextField(
                    controller: _text,
                    minLines: 1,
                    maxLines: 4,
                    maxLength: 1000,
                    textCapitalization: TextCapitalization.sentences,
                    onSubmitted: (_) => _send(),
                    decoration: InputDecoration(
                      hintText: 'Message ${widget.otherName}',
                      counterText: '',
                      isDense: true,
                      filled: true,
                      fillColor: c.bg,
                      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                      border: OutlineInputBorder(borderRadius: BorderRadius.circular(22), borderSide: BorderSide.none),
                    ),
                  ),
                ),
                const SizedBox(width: 6),
                IconButton.filled(
                  tooltip: 'Send',
                  onPressed: _sending || d == null ? null : _send,
                  style: IconButton.styleFrom(backgroundColor: Brand.teal, foregroundColor: Brand.navy),
                  icon: _sending ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.send),
                ),
              ]),
      ),
    ]);
  }
}

class _Bubble extends StatelessWidget {
  const _Bubble({required this.m});
  final ChatItem m;

  @override
  Widget build(BuildContext context) {
    final c = context.pc;
    return Align(
      alignment: m.mine ? Alignment.centerRight : Alignment.centerLeft,
      child: ConstrainedBox(
        constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * 0.78),
        child: Container(
          margin: const EdgeInsets.only(bottom: 8),
          padding: const EdgeInsets.fromLTRB(12, 8, 12, 6),
          decoration: BoxDecoration(
            color: m.mine ? Brand.navy : c.card,
            border: m.mine ? null : Border.all(color: c.border),
            borderRadius: BorderRadius.only(
              topLeft: const Radius.circular(14),
              topRight: const Radius.circular(14),
              bottomLeft: Radius.circular(m.mine ? 14 : 4),
              bottomRight: Radius.circular(m.mine ? 4 : 14),
            ),
          ),
          child: Column(crossAxisAlignment: m.mine ? CrossAxisAlignment.end : CrossAxisAlignment.start, children: [
            Text(m.body, style: TextStyle(fontSize: 15, height: 1.35, color: m.mine ? Colors.white : c.text)),
            const SizedBox(height: 2),
            Txt.caption(m.mine && m.read ? '${m.time} · Seen' : m.time, color: m.mine ? Colors.white70 : c.textMuted),
          ]),
        ),
      ),
    );
  }
}
