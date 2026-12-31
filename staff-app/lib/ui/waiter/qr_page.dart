import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:qr_flutter/qr_flutter.dart';

import '../../floor.dart';
import '../glass.dart';
import 'live_screen.dart';

class QrPage extends StatelessWidget {
  const QrPage({super.key, required this.api, this.onBack});

  final FloorApi api;
  final VoidCallback? onBack;

  @override
  Widget build(BuildContext context) {
    return AuroraBackground(
      child: LiveScreen<QrData>(
        title: 'QR codes',
        subtitle: 'Guests scan these at the table',
        interval: const Duration(seconds: 60),
        load: api.qr,
        leading: onBack == null
            ? null
            : IconButton(
                onPressed: onBack,
                icon: const Icon(Icons.arrow_back_rounded, color: Palette.ink),
              ),
        builder: (context, data) {
          return [
            if (data.wifiName.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(bottom: 14),
                child: GlassCard(
                  child: Row(
                    children: [
                      const IconBadge(icon: Icons.wifi_rounded, color: Palette.blue),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Text(
                              'Guest Wi-Fi',
                              style: TextStyle(color: Palette.muted, fontSize: 12.5),
                            ),
                            Text(
                              data.wifiName,
                              style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
                            ),
                            if (data.wifiPassword.isNotEmpty)
                              Text(
                                'Password: ${data.wifiPassword}',
                                style: const TextStyle(color: Palette.muted, fontSize: 13),
                              ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            if (data.codes.isEmpty)
              const EmptyNote(
                icon: Icons.qr_code_2_rounded,
                title: 'No QR codes yet',
                message: 'Codes appear once tables are set up on the dashboard.',
              )
            else
              GridView.count(
                crossAxisCount: 2,
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                mainAxisSpacing: 12,
                crossAxisSpacing: 12,
                childAspectRatio: 0.86,
                children: [
                  for (final code in data.codes)
                    GlassCard(
                      padding: const EdgeInsets.all(14),
                      onTap: () => _open(context, data.restaurantName, code),
                      child: Column(
                        children: [
                          Expanded(
                            child: Container(
                              padding: const EdgeInsets.all(8),
                              decoration: BoxDecoration(
                                color: Colors.white,
                                borderRadius: BorderRadius.circular(14),
                              ),
                              child: QrImageView(
                                data: code.url,
                                padding: EdgeInsets.zero,
                                eyeStyle: const QrEyeStyle(
                                  eyeShape: QrEyeShape.square,
                                  color: Palette.violetDeep,
                                ),
                                dataModuleStyle: const QrDataModuleStyle(
                                  dataModuleShape: QrDataModuleShape.square,
                                  color: Palette.ink,
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(height: 10),
                          Text(
                            code.name,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
                          ),
                          if (code.area.isNotEmpty)
                            Text(
                              code.area,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(color: Palette.muted, fontSize: 12.5),
                            ),
                        ],
                      ),
                    ),
                ],
              ),
          ];
        },
      ),
    );
  }

  void _open(BuildContext context, String restaurant, TableQr code) {
    showDialog<void>(
      context: context,
      barrierColor: Palette.ink.withValues(alpha: 0.55),
      builder: (context) => Dialog(
        backgroundColor: Colors.transparent,
        insetPadding: const EdgeInsets.all(24),
        child: GlassCard(
          padding: const EdgeInsets.all(22),
          radius: 28,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                restaurant,
                style: const TextStyle(color: Palette.muted, fontWeight: FontWeight.w600),
              ),
              const SizedBox(height: 4),
              Text(
                code.name,
                style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 16),
              Container(
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(20),
                ),
                child: QrImageView(
                  data: code.url,
                  size: 240,
                  padding: EdgeInsets.zero,
                  eyeStyle: const QrEyeStyle(
                    eyeShape: QrEyeShape.square,
                    color: Palette.violetDeep,
                  ),
                  dataModuleStyle: const QrDataModuleStyle(
                    dataModuleShape: QrDataModuleShape.square,
                    color: Palette.ink,
                  ),
                ),
              ),
              const SizedBox(height: 14),
              const Text(
                'Scan to order, call the waiter or ask for the bill',
                textAlign: TextAlign.center,
                style: TextStyle(color: Palette.muted, fontSize: 13),
              ),
              const SizedBox(height: 16),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () async {
                        await Clipboard.setData(ClipboardData(text: code.url));
                        if (context.mounted) {
                          ScaffoldMessenger.of(context).showSnackBar(
                            const SnackBar(content: Text('Link copied')),
                          );
                        }
                      },
                      icon: const Icon(Icons.link_rounded),
                      label: const Text('Copy link'),
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size.fromHeight(48),
                        foregroundColor: Palette.violet,
                        side: const BorderSide(color: Palette.violet),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: GradientButton(
                      label: 'Done',
                      onPressed: () => Navigator.of(context).pop(),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
