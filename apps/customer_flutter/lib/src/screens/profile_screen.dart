// Customer details. Name, email, age and gender are all required before booking (form 6.2).
// New customers are asked for them at checkout, once the trip details are filled in, not at sign-up.
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:primecabs_core/primecabs_core.dart';
import 'package:primecabs_ui/primecabs_ui.dart';

import '../app_state.dart';
import '../router.dart';

final _emailPattern = RegExp(r'^\S+@\S+\.\S+$');
final _namePattern = RegExp(r"^\p{L}[\p{L} .'-]*$", unicode: true);

/// Values from the booking form, used to fill in empty fields at checkout.
class ProfilePrefill {
  const ProfilePrefill({this.name, this.age, this.gender});
  final String? name, age, gender;
}

/// At checkout: asks for the customer's details if they are missing.
/// True once they are complete; false if the customer backed out.
Future<bool> ensureProfile(BuildContext context, WidgetRef ref, {ProfilePrefill? prefill}) async {
  CustomerMe me;
  try {
    me = ref.read(meProvider).value ?? await ref.read(meProvider.future);
  } catch (_) {
    return true; // the server checks again and answers PROFILE_INCOMPLETE if needed
  }
  if (me.profileComplete) return true;
  if (!context.mounted) return false;
  return await context.push<bool>('/profile?checkout=1', extra: prefill) == true;
}

class ProfileScreen extends ConsumerStatefulWidget {
  const ProfileScreen({super.key, this.checkout = false, this.prefill});

  /// The last step before payment: saving returns to the booking, which then continues.
  final bool checkout;
  final ProfilePrefill? prefill;

  @override
  ConsumerState<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends ConsumerState<ProfileScreen> {
  final _name = TextEditingController(), _age = TextEditingController(), _email = TextEditingController();
  String? _gender;
  bool _touched = false, _busy = false, _filled = false;

  @override
  void dispose() {
    for (final c in [_name, _age, _email]) {
      c.dispose();
    }
    super.dispose();
  }

  void _fill(CustomerMe me) {
    if (_filled) return;
    _filled = true;
    final p = widget.prefill;
    _name.text = me.name ?? p?.name ?? '';
    _age.text = me.age?.toString() ?? p?.age ?? '';
    _email.text = me.email ?? '';
    _gender = me.gender ?? p?.gender;
  }

  Map<String, String?> get _errors {
    final age = int.tryParse(_age.text);
    final name = _name.text.trim();
    return {
      'name': name.length < 2 || !_namePattern.hasMatch(name) ? 'Enter your full name' : null,
      'email': !_emailPattern.hasMatch(_email.text.trim()) ? 'Enter a valid email address' : null,
      'age': age == null || age < 1 || age > 120 ? 'Enter your age' : null,
      'gender': _gender == null ? 'Choose one' : null,
    };
  }

  String? _show(String k) => _touched ? _errors[k] : null;

  Future<void> _save() async {
    setState(() => _touched = true);
    if (_errors.values.any((e) => e != null)) return;
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).put('/me', {
        'name': _name.text.trim(),
        'email': _email.text.trim(),
        'age': int.parse(_age.text),
        'gender': _gender,
      });
      ref.invalidate(meProvider);
      if (!mounted) return;
      if (widget.checkout) {
        context.pop(true);
      } else {
        toast(context, 'Details saved');
        goBack(context, '/account');
      }
    } on ApiError catch (e) {
      if (mounted) toast(context, e.message, error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(meProvider).value;
    if (me != null) _fill(me);
    return Scaffold(
      appBar: AppBar(title: Text(widget.checkout ? 'About you' : 'Your details')),
      body: PcScreen(
        footer: Btn(widget.checkout ? 'Save and continue' : 'Save', loading: _busy, onPressed: _save),
        children: [
          if (widget.checkout) const Txt.small('One last step before you pay. We need these once: your e-ticket and booking emails use them.'),
          PcField(label: 'Full name', controller: _name, error: _show('name'), textCapitalization: TextCapitalization.words, autofillHints: const [AutofillHints.name], onChanged: (_) => setState(() {})),
          PcField(label: 'Email', controller: _email, error: _show('email'), keyboardType: TextInputType.emailAddress, autofillHints: const [AutofillHints.email], onChanged: (_) => setState(() {})),
          PcField(
            label: 'Age',
            controller: _age,
            error: _show('age'),
            keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(3)],
            onChanged: (_) => setState(() {}),
          ),
          PcChoice<String>(
            label: 'Gender',
            value: _gender,
            error: _show('gender'),
            onChanged: (v) => setState(() => _gender = v),
            options: const [ChoiceOption('MALE', 'Male'), ChoiceOption('FEMALE', 'Female'), ChoiceOption('OTHER', 'Other')],
          ),
          if (me != null) InfoRow('Mobile number', phone(me.phone)),
        ],
      ),
    );
  }
}
