import { Button, Txt } from "@krizaka/ui/native";
import * as React from "react";
import { View } from "react-native";

import { useI18n } from "@/i18n";

/** What a part of a screen says while its data is on its way, and when it did not come: the reason, and the button that asks again. */
export function LoadNotice({
  query,
}: Readonly<{ query: { isPending: boolean; isError: boolean; isFetching: boolean; refetch: () => unknown } }>) {
  const { t } = useI18n();
  if (query.isError) {
    return (
      <View style={{ gap: 12 }}>
        <Txt tone="danger">{t("common.offline")}</Txt>
        <Button
          variant="secondary"
          label={t("common.retry")}
          loading={query.isFetching}
          onPress={() => query.refetch()}
        />
      </View>
    );
  }
  return query.isPending ? <Txt tone="secondary">{t("common.loading")}</Txt> : null;
}
