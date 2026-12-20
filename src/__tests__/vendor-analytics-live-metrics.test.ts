import fs from 'fs';
import path from 'path';

describe('Vendor Statistics live metrics and Public Profile preview', () => {
  it('removes fabricated Profile Views and hardcoded placeholder fallbacks from VendorAnalyticsScreen', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '../screens/VendorAnalyticsScreen.tsx'),
      'utf8',
    );
    expect(src).not.toMatch(/\|\|\s*(1256|874|156|92|24750)\b/);
    expect(src).not.toMatch(/1\.45/);
    expect(src).not.toMatch(/Profile Views/);
    expect(src).not.toMatch(/Peak lunch \+ evening pattern from mock/);
    expect(src).toMatch(/Offer Views/);
    expect(src).toMatch(/Offer Taps/);
    expect(src).toMatch(/Reel Views/);
  });

  it('provides a Public Profile preview shortcut in VendorStudioProfileScreen', () => {
    const biz = fs.readFileSync(
      path.join(__dirname, '../screens/VendorStudioProfileScreen.tsx'),
      'utf8',
    );
    expect(biz).toMatch(/navigation\.navigate\('VendorProfile',\s*\{\s*vendorId:\s*vendor\.id,\s*self:\s*true\s*\}/);
    expect(biz).toMatch(/Public Profile/);
  });
});
