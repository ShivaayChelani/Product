import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

describe('iOS Release signing configuration', () => {
  it('configures manual Apple Distribution signing only on PalSafar Release target', () => {
    const pbxproj = read('ios/PalSafar.xcodeproj/project.pbxproj');

    const releaseMatch = pbxproj.match(
      /13B07F951A680F5B00A75B9A \/\* Release \*\/ = \{([\s\S]*?)\n\t\t\};/,
    );
    expect(releaseMatch).not.toBeNull();
    const appRelease = releaseMatch![1];
    expect(appRelease).toContain('CODE_SIGN_STYLE = Manual;');
    expect(appRelease).toContain('CODE_SIGN_IDENTITY = "Apple Distribution";');
    expect(appRelease).toContain('"CODE_SIGN_IDENTITY[sdk=iphoneos*]" = "Apple Distribution";');
    expect(appRelease).toContain('DEVELOPMENT_TEAM = G2MLFC7B5R;');
    expect(appRelease).toContain('PRODUCT_BUNDLE_IDENTIFIER = com.palsasafar;');
    expect(appRelease).toMatch(/PROVISIONING_PROFILE_SPECIFIER = [^"]+;/);

    const debugMatch = pbxproj.match(
      /13B07F941A680F5B00A75B9A \/\* Debug \*\/ = \{([\s\S]*?)\n\t\t\};/,
    );
    expect(debugMatch).not.toBeNull();
    expect(debugMatch![1]).not.toContain('Apple Distribution');
  });

  it('keeps Pods targets unsigned in Podfile', () => {
    const podfile = read('ios/Podfile');
    expect(podfile).toContain("config.build_settings['CODE_SIGNING_ALLOWED'] = 'NO'");
    expect(podfile).toContain("config.build_settings.delete('PROVISIONING_PROFILE_SPECIFIER')");
    expect(podfile).toContain("config.build_settings.delete('PROVISIONING_PROFILE')");
  });

  it('configures manual App Store ExportOptions.plist', () => {
    const plist = read('ios/ExportOptions.plist');
    expect(plist).toContain('<string>app-store-connect</string>');
    expect(plist).toContain('<string>G2MLFC7B5R</string>');
    expect(plist).toContain('<string>manual</string>');
    expect(plist).toContain('<string>Apple Distribution</string>');
    expect(plist).toContain('<key>com.palsasafar</key>');
  });

  it('validates certificate, App Store profile, capabilities, and scopes signing to PalSafar in ios-release.yml', () => {
    const workflow = read('.github/workflows/ios-release.yml');

    expect(workflow).toContain('Validate signing certificate & App Store provisioning profile');
    expect(workflow).toContain('ExpirationDate');
    expect(workflow).toContain('ProvisionedDevices');
    expect(workflow).toContain('ProvisionsAllDevices');
    expect(workflow).toContain('get-task-allow');
    expect(workflow).toContain('application-identifier');
    expect(workflow).toContain('DeveloperCertificates');
    expect(workflow).toContain('aps-environment');
    expect(workflow).toContain('com.apple.developer.applesignin');
    expect(workflow).toContain("app_target = proj.native_targets.find { |t| t.name == 'PalSafar' }");

    // Ensure xcodebuild archive does not pass global signing overrides that hit Pods targets
    const archiveBlock = workflow.match(/- name: Archive \(xcodebuild\)[\s\S]*?- name: Export IPA/);
    expect(archiveBlock).not.toBeNull();
    expect(archiveBlock![0]).not.toContain('PROVISIONING_PROFILE_SPECIFIER=');
    expect(archiveBlock![0]).not.toContain('CODE_SIGN_STYLE=');
  });

  it('never reads a GITHUB_ENV-exported variable within the same workflow step', () => {
    const workflow = read('.github/workflows/ios-release.yml');
    const stepBlocks = workflow.split(/\n\s{6}- name: /).slice(1);
    expect(stepBlocks.length).toBeGreaterThan(5);

    for (const block of stepBlocks) {
      const assigned = new Set<string>();
      for (const m of block.matchAll(/["']?([A-Z][A-Z0-9_]+)(?:=|<<)[^\n]*>>\s*["']?\$GITHUB_ENV/g)) {
        assigned.add(m[1]);
      }
      for (const m of block.matchAll(/envf\.write\(f["']([A-Z][A-Z0-9_]+)=/g)) {
        assigned.add(m[1]);
      }
      for (const varName of assigned) {
        expect(block).not.toMatch(new RegExp(`\\$\\{?${varName}\\}?`));
      }
    }

    const installStep = stepBlocks.find((b) => b.startsWith('Install provisioning profile'));
    expect(installStep).toBeDefined();
    expect(installStep).toContain('shutil.copyfile(pp_path, dest)');
    expect(installStep).toContain('if not uuid or not name:');
    expect(installStep).toContain('os.path.getsize(dest) == 0');
  });
});
