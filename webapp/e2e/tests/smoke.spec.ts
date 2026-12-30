import { expect, test } from "@playwright/test";

test("shows Google sign-in without first-user setup guidance", async ({
  page,
}) => {
  await page.goto("/login");
  await expect(
    page.getByRole("heading", { name: "Sign in to HobbyStall" }),
  ).toBeVisible();
  const signIn = page.getByRole("link", { name: "Continue with Google" });
  await expect(signIn).toBeVisible();
  await expect(signIn).toHaveAttribute("href", "/api/auth/google?next=%2F");
  await expect(page.getByLabel("Email")).toHaveCount(0);
  await expect(page.getByLabel("Password")).toHaveCount(0);
  await expect(
    page.getByText(
      "On a new installation, the first verified Google account becomes admin. After setup, an admin must invite you.",
    ),
  ).toHaveCount(0);
});
