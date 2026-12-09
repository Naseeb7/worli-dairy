import { calculateAppliedOfferAmountPaise, calculateRechargeBonusPaise } from "../src/domains/offers/offer.service";

describe("server-side offer savings calculations", () => {
  it("caps fixed order discounts at the transaction amount and rounds percentages down to paise", () => {
    expect(calculateAppliedOfferAmountPaise({ valueType: "fixed_paise", value: 1500 }, 1000)).toBe(1000);
    expect(calculateAppliedOfferAmountPaise({ valueType: "percentage", value: 33 }, 101)).toBe(33);
  });

  it("calculates recharge bonuses separately and permits an explicitly larger fixed bonus", () => {
    expect(calculateRechargeBonusPaise({ valueType: "fixed_paise", value: 5000 }, 1000)).toBe(5000);
    expect(calculateRechargeBonusPaise({ valueType: "percentage", value: 15 }, 101)).toBe(15);
  });
});
