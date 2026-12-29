"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { getFinancialServiceStatus } = require("../lib/financial-services");

test("financial service status is guide-only and never accepts or stores identity data", () => {
  const status = getFinancialServiceStatus();
  assert.equal(status.mode, "guide_only");
  assert.equal(status.services.shahkar.providerConnected, false);
  assert.equal(status.services.creditInquiry.providerConnected, false);
  assert.equal(status.privacy.acceptsNationalId, false);
  assert.equal(status.privacy.acceptsMobileNumber, false);
  assert.equal(status.privacy.storesInquiryResults, false);
});
