import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import {
  accountsApi,
  type AccountsSummary,
  type BankAccountsImportResult,
  type CfasBalancesImportResult,
  type CfasFeedImportResult,
  type CfasInterest,
} from "@/lib/api";
import StatTile from "@/components/dashboard/StatTile";
import ExportButton from "@/components/ExportButton";
import CsvUploadButton from "@/components/CsvUploadButton";
import SheetButtons from "@/components/SheetButtons";
import CfasInterestPanel from "@/components/accounts/CfasInterestPanel";
import DailyBalancesGrid from "@/components/accounts/DailyBalancesGrid";
import { dailyBalancesApi, type DailyBalances } from "@/lib/dailyBalancesApi";

function money(v: number): string {
  return `${Math.round(v) < 0 ? "âˆ’" : ""}$${Math.abs(Math.round(v)).toLocaleString()}`; // "âˆ’$1,234", as on the CFAS card
}

function describeBankAccountsImport(result: BankAccountsImportResult): string {
  return `Replaced the account list with ${result.accountsReplaced} accounts.`;
}

function describeCfasImport(result: CfasBalancesImportResult): string {
  return `${result.inserted} new, ${result.updated} updated (${result.validRows} of ${result.rawRows} rows valid).`;
}

function describeCfasFeedImport(result: CfasFeedImportResult): string {
  return `${result.loaded} of ${result.rawRows} rows loaded, replacing the ${result.replaced} from the last upload.`;
}

const Accounts = () => {
  const { toast } = useToast();
  const [summary, setSummary] = useState<AccountsSummary | null>(null);
  const [ledger, setLedger] = useState<CfasInterest | null>(null);
  const [daily, setDaily] = useState<DailyBalances | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  function refresh() {
    return Promise.all([
      accountsApi.summary().then(setSummary),
      accountsApi.cfasInterest().then(setLedger),
      dailyBalancesApi.get().then(setDaily),
    ]).catch(
      (error) => {
        toast({
          variant: "destructive",
          title: "Failed to load accounts",
          description: error instanceof Error ? error.message : undefined,
        });
      },
    );
  }

  useEffect(() => {
    refresh().finally(() => setIsLoading(false));
  }, [toast]);

  if (isLoading || !summary) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  const depositCount = summary.latestBalances.filter((b) => b.isDeposit).length;
  const balanceCount = summary.latestBalances.length - depositCount;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Accounts</h1>
        <SheetButtons
          rows={[
            {
              upload: <CsvUploadButton permission="accounts.upload" label="Import CFAS_FUNDED" onUpload={accountsApi.importCfasFunded} describeResult={describeCfasFeedImport} onSuccess={refresh} />,
              export: <ExportButton sheet="cfas_funded" tab="CFAS_FUNDED" permission="accounts.export" />,
            },
            {
              upload: <CsvUploadButton permission="accounts.upload" label="Import CFAS_SETTLED" onUpload={accountsApi.importCfasSettled} describeResult={describeCfasFeedImport} onSuccess={refresh} />,
              export: <ExportButton sheet="cfas_settled" tab="CFAS_SETTLED" permission="accounts.export" />,
            },
            {
              upload: <CsvUploadButton permission="accounts.upload" label="Import CFAS_CAPITAL" onUpload={accountsApi.importCfasCapital} describeResult={describeCfasFeedImport} onSuccess={refresh} />,
              export: <ExportButton sheet="cfas_capital" tab="CFAS_CAPITAL" permission="accounts.export" />,
            },
            {
              upload: <CsvUploadButton permission="accounts.upload" label="Import BANK_ACCOUNTS" onUpload={accountsApi.importBankAccounts} describeResult={describeBankAccountsImport} onSuccess={refresh} />,
              export: <ExportButton sheet="bank_accounts" tab="BANK_ACCOUNTS" permission="accounts.export" />,
            },
            {
              upload: <CsvUploadButton permission="accounts.upload" label="Import CFAS_BALANCES" onUpload={accountsApi.importCfasBalances} describeResult={describeCfasImport} onSuccess={refresh} />,
              export: <ExportButton sheet="cfas_balances" tab="CFAS_BALANCES" permission="accounts.export" />,
            },
          ]}
        />
      </div>
      <p className="text-sm text-muted-foreground">
        Latest balance per account{summary.asOf ? ` as of ${summary.asOf.slice(0, 10)}` : ""}. Deposit lines are
        money landing in accounts already counted, so they are shown beside cash on hand and not added to it.
      </p>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
        <StatTile
          label="Cash on hand"
          value={money(summary.totalCash)}
          sublabel={`${balanceCount} balance${balanceCount === 1 ? "" : "s"}`}
        />
        <StatTile label="CFAS cash in bank" value={money(summary.cfasCash)} sublabel="included in cash on hand" />
        {depositCount > 0 && (
          <StatTile
            label="Landing today"
            value={money(summary.depositTotal)}
            sublabel={`${depositCount} deposit line${depositCount === 1 ? "" : "s"} Â· not yet a balance`}
          />
        )}
        {daily && (
          <StatTile
            label="Days of balances"
            value={daily.daysOfBalances.toLocaleString()}
            sublabel={
              daily.daysOfBalances === 0
                ? "no balance file loaded"
                : `${daily.oldest} to ${daily.newest} Â· ${
                    daily.behind ? `${daily.behind} day${daily.behind === 1 ? "" : "s"} behind the book` : "current to the book"
                  }`
            }
            negative={!!daily.behind}
          />
        )}
        {daily && (
          <StatTile
            label="Overdrawn"
            value={daily.overdrawn.length.toLocaleString()}
            sublabel={
              daily.overdrawn.length
                ? daily.overdrawn.map((a) => `${a.account} ${money(a.balance)}`).join(" Â· ")
                : `no account below zero on its latest balance${
                    daily.daysBelowZero ? ` Â· ${daily.daysBelowZero} day${daily.daysBelowZero === 1 ? "" : "s"} below zero in the grid` : ""
                  }`
            }
            negative={daily.overdrawn.length > 0}
          />
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Latest balances</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Account</TableHead>
                <TableHead>Balance</TableHead>
                <TableHead>As of</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {summary.latestBalances.map((b) => (
                <TableRow key={b.account}>
                  <TableCell className="font-medium">
                    {b.account}
                    {b.isDeposit && <span className="ml-2 text-xs text-muted-foreground">deposit Â· not in cash on hand</span>}
                  </TableCell>
                  <TableCell>{money(b.balance)}</TableCell>
                  <TableCell>{b.balance_date.slice(0, 10)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {daily && <DailyBalancesGrid data={daily} />}

      {ledger && <CfasInterestPanel ledger={ledger} />}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Bank accounts</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Entity</TableHead>
                <TableHead>Bank</TableHead>
                <TableHead>Account</TableHead>
                <TableHead>Purpose</TableHead>
                <TableHead>Last 4</TableHead>
                <TableHead>Active</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {summary.accounts.map((a) => (
                <TableRow key={a.id}>
                  <TableCell>{a.entity ?? "â€”"}</TableCell>
                  <TableCell>{a.bank ?? "â€”"}</TableCell>
                  <TableCell>{a.account_name ?? "â€”"}</TableCell>
                  <TableCell>{a.purpose ?? "â€”"}</TableCell>
                  <TableCell>{a.last_four ?? "â€”"}</TableCell>
                  <TableCell>{a.active ? "Yes" : "No"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
};

export default Accounts;
