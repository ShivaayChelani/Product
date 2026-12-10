import fs from 'fs';
import path from 'path';

describe('BecomeCreatorScreen resilience & Android 15 crash prevention (ANDROID-8M)', () => {
  const filePath = path.join(__dirname, '../screens/BecomeCreatorScreen.tsx');
  const content = fs.readFileSync(filePath, 'utf8');

  it('safely guards user context and avoids uncaught null dereferencing', () => {
    // Must NOT access user.creatorProfile or user.phoneNumber directly without optional chaining
    expect(content).not.toMatch(/\buser\.creatorProfile\b/);
    expect(content).not.toMatch(/\buser\.phoneNumber\b/);
    expect(content).toMatch(/user\?\.creatorProfile/);
    expect(content).toMatch(/user\?\.phoneNumber/);
  });

  it('handles Android hardware Back button via BackHandler', () => {
    expect(content).toMatch(/BackHandler\.addEventListener\('hardwareBackPress'/);
    expect(content).toMatch(/sub\.remove\(\)/);
  });

  it('implements isMountedRef to prevent native callbacks from updating unmounted state', () => {
    expect(content).toMatch(/isMountedRef\s*=\s*useRef\(true\)/);
    expect(content).toMatch(/isMountedRef\.current\s*=\s*false/);
  });

  it('provides defensive fallback for native photo picker to prevent JNI SIGABRT crashes', () => {
    expect(content).toMatch(/launchImageLibrary\(\{/);
    expect(content).toMatch(/catch\s*\(\w+\)\s*\{[\s\S]*launchImageLibrary\(\{[\s\S]*mediaType:\s*'photo'/);
  });
});
