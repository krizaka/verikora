import { ThemeProvider } from "@krizaka/ui/native";
import { fireEvent, render, screen } from "@testing-library/react-native";
import * as React from "react";

import { I18nProvider } from "@/i18n";
import { LoadNotice } from "@/ui/LoadNotice";

const show = async (state: { isPending: boolean; isError: boolean }) => {
  const refetch = jest.fn();
  await render(
    <ThemeProvider>
      <I18nProvider locale="fr">
        <LoadNotice query={{ ...state, isFetching: false, refetch }} />
      </I18nProvider>
    </ThemeProvider>,
  );
  return refetch;
};

describe("data a screen waits for (krizaka-internal#8771)", () => {
  it("says that it did not come, and asks again on a press", async () => {
    const refetch = await show({ isPending: false, isError: true });
    expect(screen.getByText(/ne répond pas/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Réessayer" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("says that it is on its way, and nothing once it is there", async () => {
    await show({ isPending: true, isError: false });
    expect(screen.getByText("Chargement…")).toBeTruthy();
    await show({ isPending: false, isError: false });
    expect(screen.queryByRole("button")).toBeNull();
  });
});
