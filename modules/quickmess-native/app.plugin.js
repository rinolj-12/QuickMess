const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withAndroidColors,
  withDangerousMod,
} = require('expo/config-plugins');

const NATIVE_PERMISSIONS = [
  'android.permission.REQUEST_INSTALL_PACKAGES',
];

const PACKAGE_PREFIX = 'com.rinol.quickmess.nativeapp';

const LAUNCHER_ICON_ALIASES = [
  {
    name: '.MainActivityAliasOrange',
    enabled: 'true',
    icon: '@mipmap/ic_launcher_orange',
    roundIcon: '@mipmap/ic_launcher_orange',
  },
  {
    name: '.MainActivityAliasBlue',
    enabled: 'false',
    icon: '@mipmap/ic_launcher_blue',
    roundIcon: '@mipmap/ic_launcher_blue',
  },
  {
    name: '.MainActivityAliasEmerald',
    enabled: 'false',
    icon: '@mipmap/ic_launcher_emerald',
    roundIcon: '@mipmap/ic_launcher_emerald',
  },
  {
    name: '.MainActivityAliasRose',
    enabled: 'false',
    icon: '@mipmap/ic_launcher_rose',
    roundIcon: '@mipmap/ic_launcher_rose',
  },
  {
    name: '.MainActivityAliasViolet',
    enabled: 'false',
    icon: '@mipmap/ic_launcher_violet',
    roundIcon: '@mipmap/ic_launcher_violet',
  },
  {
    name: '.MainActivityAliasMono',
    enabled: 'false',
    icon: '@mipmap/ic_launcher_mono',
    roundIcon: '@mipmap/ic_launcher_mono',
  },
];

const ICON_COLORS = {
  iconBackground: '#F97316',
  icon_bg_orange: '#F97316',
  icon_bg_blue: '#3B82F6',
  icon_bg_emerald: '#10B981',
  icon_bg_rose: '#F43F5E',
  icon_bg_violet: '#8B5CF6',
  icon_bg_mono: '#18181B',
  colorPrimary: '#F97316',
};

function isMainLauncherIntentFilter(filter) {
  const hasMain = (filter.action || []).some(
    (a) => a.$ && a.$['android:name'] === 'android.intent.action.MAIN',
  );
  const hasLauncher = (filter.category || []).some(
    (c) => c.$ && c.$['android:name'] === 'android.intent.category.LAUNCHER',
  );
  return hasMain && hasLauncher;
}

function buildLauncherAliasEntry(alias) {
  return {
    $: {
      'android:name': alias.name,
      'android:enabled': alias.enabled,
      'android:exported': 'true',
      'android:icon': alias.icon,
      'android:roundIcon': alias.roundIcon,
      'android:label': '@string/app_name',
      'android:targetActivity': '.MainActivity',
    },
    'intent-filter': [
      {
        action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
        category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
      },
    ],
    'meta-data': [
      {
        $: {
          'android:name': 'android.app.shortcuts',
          'android:resource': '@xml/quickmess_shortcuts',
        },
      },
    ],
  };
}

function copyDirRecursive(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, dstPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function withQuickMessNative(config) {
  config = withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest['uses-permission'] = manifest['uses-permission'] || [];
    for (const perm of NATIVE_PERMISSIONS) {
      const exists = manifest['uses-permission'].some(
        (entry) => entry.$ && entry.$['android:name'] === perm,
      );
      if (!exists) {
        manifest['uses-permission'].push({ $: { 'android:name': perm } });
      }
    }

    const app = manifest.application && manifest.application[0];
    if (app) {
      app.$ = app.$ || {};
      app.$['android:allowBackup'] = 'false';

      // Ensure FileProvider for in-app APK updater survives `npx expo prebuild`
      app.provider = app.provider || [];
      const fileProviderName = 'androidx.core.content.FileProvider';
      const fileProviderAuth = '${applicationId}.fileprovider';
      if (!app.provider.some((p) => p.$ && p.$['android:authorities'] === fileProviderAuth)) {
        app.provider.push({
          $: {
            'android:name': fileProviderName,
            'android:authorities': fileProviderAuth,
            'android:exported': 'false',
            'android:grantUriPermissions': 'true',
          },
          'meta-data': [
            {
              $: {
                'android:name': 'android.support.FILE_PROVIDER_PATHS',
                'android:resource': '@xml/apk_file_paths',
              },
            },
          ],
        });
      }

      app.receiver = app.receiver || [];
      const widgetRcvName = `${PACKAGE_PREFIX}.QuickMessWidgetProvider`;
      if (!app.receiver.some((r) => r.$ && r.$['android:name'] === widgetRcvName)) {
        app.receiver.push({
          $: {
            'android:name': widgetRcvName,
            'android:exported': 'true',
          },
          'intent-filter': [
            {
              action: [{ $: { 'android:name': 'android.appwidget.action.APPWIDGET_UPDATE' } }],
            },
          ],
          'meta-data': [
            {
              $: {
                'android:name': 'android.appwidget.provider',
                'android:resource': '@xml/quickmess_widget_info',
              },
            },
          ],
        });
      }

      const mainActivity = (app.activity || []).find(
        (act) => act.$ && (act.$['android:name'] === '.MainActivity' || act.$['android:name'].endsWith('.MainActivity')),
      );
      if (mainActivity) {
        if (Array.isArray(mainActivity['intent-filter'])) {
          mainActivity['intent-filter'] = mainActivity['intent-filter'].filter(
            (filter) => !isMainLauncherIntentFilter(filter),
          );
        }
        mainActivity['meta-data'] = mainActivity['meta-data'] || [];
        if (!mainActivity['meta-data'].some((m) => m.$ && m.$['android:name'] === 'android.app.shortcuts')) {
          mainActivity['meta-data'].push({
            $: {
              'android:name': 'android.app.shortcuts',
              'android:resource': '@xml/quickmess_shortcuts',
            },
          });
        }
      }

      app['activity-alias'] = app['activity-alias'] || [];
      for (const alias of LAUNCHER_ICON_ALIASES) {
        const entry = buildLauncherAliasEntry(alias);
        const existingIdx = app['activity-alias'].findIndex(
          (a) => a.$ && a.$['android:name'] === alias.name,
        );
        if (existingIdx >= 0) {
          app['activity-alias'][existingIdx] = entry;
        } else {
          app['activity-alias'].push(entry);
        }
      }
    }
    return cfg;
  });

  config = withAndroidColors(config, (cfg) => {
    const resources = cfg.modResults.resources || (cfg.modResults.resources = {});
    const colors = resources.color || (resources.color = []);
    for (const [name, value] of Object.entries(ICON_COLORS)) {
      const existing = colors.find((c) => c.$ && c.$.name === name);
      if (existing) {
        existing._ = value;
      } else {
        colors.push({ $: { name }, _: value });
      }
    }
    return cfg;
  });

  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const resDir = path.join(cfg.modRequest.platformProjectRoot, 'app/src/main/res');

      const pluginAssetsResDir = path.join(__dirname, 'assets', 'res');
      if (fs.existsSync(pluginAssetsResDir)) {
        copyDirRecursive(pluginAssetsResDir, resDir);
      }

      const v31Dir = path.join(resDir, 'values-v31');
      fs.mkdirSync(v31Dir, { recursive: true });
      fs.writeFileSync(
        path.join(v31Dir, 'colors.xml'),
        `<resources>\n  <!-- Android 12+ Material You dynamic wallpaper accent behind the cloche foreground -->\n  <color name="iconBackground">@android:color/system_accent1_200</color>\n</resources>\n`,
      );
      return cfg;
    },
  ]);

  return config;
}

module.exports = withQuickMessNative;
