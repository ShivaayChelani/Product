import fs from 'fs';
import path from 'path';

describe('Vendor subscription + premium UI', () => {
  const sub = fs.readFileSync(path.join(__dirname, '../screens/VendorSubscriptionScreen.tsx'), 'utf8');
  const preview = fs.readFileSync(path.join(__dirname, '../screens/VendorListingPreviewScreen.tsx'), 'utf8');
  const premium = fs.readFileSync(path.join(__dirname, '../screens/PremiumUpgradeScreen.tsx'), 'utf8');
  const checkout = fs.readFileSync(path.join(__dirname, '../screens/RazorpayCheckoutScreen.tsx'), 'utf8');
  const dash = fs.readFileSync(path.join(__dirname, '../screens/VendorDashboardScreen.tsx'), 'utf8');

  it('gates Starter Growth Unlimited CTAs behind store compliance while preserving subscriber usage counters', () => {
    expect(sub).toMatch(/isDigitalPurchaseAvailableInApp/);
    expect(sub).toMatch(/canPurchaseInApp/);
    expect(sub).toMatch(/Choose \{plan\.name\}/);
    expect(sub).toMatch(/You're upgrading to/);
    expect(sub).toMatch(/Pay \$\{formatInr/);
    expect(sub).toMatch(/listing\.offersUsed/);
    expect(sub).toMatch(/CURRENT PLAN/);
    expect(sub).toMatch(/BillingHistory/);
    expect(sub).toMatch(/vendor-starter/);
    expect(sub).toMatch(/vendor-growth/);
    expect(sub).toMatch(/vendor-unlimited/);
    expect(sub).toMatch(/p\.period === 'MONTHLY'/);
    expect(sub).not.toMatch(/plans\[0\]/);
    expect(sub).not.toMatch(/Silver · Gold · Platinum · Diamond/);
  });

  it('preview never claims the listing is publicly live when inactive and gates upgrade prompts', () => {
    expect(preview).toMatch(/Your listing is not live yet/);
    expect(preview).toMatch(/Preview never makes you publicly visible/);
    expect(preview).toMatch(/isDigitalPurchaseAvailableInApp\(\)/);
  });

  it('premium UI gates digital purchase UI cleanly while keeping active entitlements & BillingHistory intact', () => {
    expect(premium).toMatch(/isDigitalPurchaseAvailableInApp/);
    expect(premium).toMatch(/Ad-Free Experience/i);
    expect(premium).toMatch(/refreshEntitlements/);
    expect(premium).toMatch(/BillingHistory/);
    expect(premium).not.toMatch(/Secure checkout powered by Razorpay/i);
    expect(premium).not.toMatch(/₹199/);
    expect(premium).not.toMatch(/plans\[0\]/);
  });

  it('checkout verifies with the server before treating payment as success', () => {
    expect(checkout).toMatch(/verifyRazorpayPayment/);
    expect(checkout).toMatch(/refreshEntitlements/);
    expect(checkout).toMatch(/phase === 'verifying'/);
    expect(checkout).toMatch(/phase === 'failed'/);
    expect(checkout).not.toMatch(/paymentSuccess:\s*true/);
  });

  it('vendor dashboard exposes listing status and gates non-compliant upgrade banner', () => {
    expect(dash).toMatch(/Verification rejected/);
    expect(dash).toMatch(/Awaiting verification/);
    expect(dash).toMatch(/Active Offers/);
    expect(dash).toMatch(/Live now/);
    expect(dash).toMatch(/View listing/);
    expect(dash).toMatch(/isDigitalPurchaseAvailableInApp\(\)/);
    expect(dash).toMatch(/navigate\('VendorSubscription'\)/);
    expect(dash).not.toMatch(/reelCount \?\? 2/);
  });
});
