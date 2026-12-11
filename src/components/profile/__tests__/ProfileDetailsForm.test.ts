import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

import { ProfileDetailsForm, type ProfileDetails } from "@/components/profile/ProfileDetailsForm";

function details(overrides: Partial<ProfileDetails> = {}): ProfileDetails {
  return {
    full_name: "Ada Example",
    phone: "0803 123 4567",
    contact_email: "ada@example.com",
    gender: "female",
    percent: 40,
    complete: false,
    ...overrides,
  };
}

const render = (overrides: Partial<ProfileDetails> = {}, props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    createElement(ProfileDetailsForm, {
      role: "student",
      initial: details(overrides),
      ...props,
    }),
  );

describe("ProfileDetailsForm — student dropdowns", () => {
  it("offers religion as a list, not a free-text box", () => {
    const markup = render();
    expect(markup).toContain('id="student-religion"');
    for (const option of ["Muslim", "Christian", "Traditional worshipper", "Other"]) {
      expect(markup).toContain(`>${option}<`);
    }
  });

  it("offers the eight blood groups", () => {
    const markup = render();
    expect(markup).toContain('id="student-blood_group"');
    for (const option of ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]) {
      expect(markup).toContain(`>${option}<`);
    }
  });

  it("keeps a value that is not on the list instead of blanking it", () => {
    // Anything typed before the lists existed must survive opening the form.
    const markup = render({ religion: "christian", blood_group: "O positive" });
    // A near-miss spelling is shown as the list's own wording…
    expect(markup).toContain('value="Christian" selected');
    // …and an answer with no equivalent is kept as its own option.
    expect(markup).toContain('value="O positive"');
  });

  it("leaves the other optional fields as text boxes", () => {
    const markup = render();
    expect(markup).toContain("Home address");
    expect(markup).toContain("Nationality");
    expect(markup).toContain("Health notes");
    expect(markup).not.toContain('id="student-parent_location"');
  });
});

describe("ProfileDetailsForm — completion placement", () => {
  it("shows the completion bar by default", () => {
    expect(render()).toContain("Profile completion");
  });

  it("can hide it when the page prints it at the top instead", () => {
    expect(render({}, { showProgress: false })).not.toContain("Profile completion");
  });

  it("renders a leading block inside the form", () => {
    const markup = render({}, { leading: createElement("p", null, "IDENTITY-BLOCK") });
    expect(markup).toContain("IDENTITY-BLOCK");
  });
});
