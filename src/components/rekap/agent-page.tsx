import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check, CircleAlert, Copy, KeyRound, Plus, Trash2 } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useApp } from "./app-provider";
import { ApiError, agentAction, fetchAgent } from "./api";
import type { AgentToken } from "./api";
import { ConfirmDialog } from "./confirm-dialog";
import { PageHeader } from "./page-header";
import { QueryError } from "./query-error";
import { queryKeys } from "./query-keys";

const dateFormat = new Intl.DateTimeFormat("id-ID", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Jakarta",
});

function formatDate(value: number) {
  return dateFormat.format(value);
}

type AgentSetup = {
  value: string;
  label: string;
  instruction: string;
  build: (endpoint: string, token: string) => string;
};

const agentSetups: AgentSetup[] = [
  {
    value: "hermes",
    label: "Hermes",
    instruction: "Tempel di chat Hermes.",
    build: (endpoint, token) =>
      `Add an MCP server named "rekap" to my Hermes agent. It is a remote MCP server over Streamable HTTP at ${endpoint}. Use the HTTP header "Authorization: Bearer ${token}" for authentication. After you add it, list the available Rekap tools.`,
  },
  {
    value: "openclaw",
    label: "OpenClaw",
    instruction: "Tempel di chat OpenClaw.",
    build: (endpoint, token) =>
      `Add an MCP server named "rekap" to my OpenClaw agent. It is a remote MCP server over Streamable HTTP at ${endpoint}. Use the HTTP header "Authorization: Bearer ${token}" for authentication. After you add it, list the available Rekap tools.`,
  },
  {
    value: "grok",
    label: "Grok Bot",
    instruction: "Tempel di chat Grok Bot.",
    build: (endpoint, token) =>
      `Add a custom MCP connector named "Rekap" to my Grok Bot. Use Remote HTTPS with the Streamable HTTP server at ${endpoint}. Use the HTTP header "Authorization: Bearer ${token}" for authentication. After you add it, list the available Rekap tools.`,
  },
  {
    value: "muse",
    label: "Meta Muse",
    instruction: "Tempel di chat Muse.",
    build: (endpoint, token) =>
      `Build a custom connector to Rekap. It is a remote MCP server over Streamable HTTP at ${endpoint}. Use the HTTP header "Authorization: Bearer ${token}" for authentication. The server exposes list_categories, add_expense, add_expenses, search_expenses, and spending_summary. List the tools, then save this as a reusable skill named "rekap".`,
  },
];

function InlineCode({ children }: { children: ReactNode }) {
  return (
    <code className="rounded-md border border-border bg-secondary/60 px-1.5 py-0.5 font-mono text-[0.85em] text-foreground">
      {children}
    </code>
  );
}

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    setCopied(false);
  }, [value]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <Button type="button" variant="outline" size="sm" onClick={copy} disabled={!value}>
      {copied ? <Check /> : <Copy />}
      {copied ? "Tersalin" : "Salin"}
    </Button>
  );
}

export function AgentPage() {
  const queryClient = useQueryClient();
  const { selectedProfile, selectedProfileId, handleUnauthorized } = useApp();
  const [name, setName] = useState("");
  const [newToken, setNewToken] = useState("");
  const [revokeTarget, setRevokeTarget] = useState<AgentToken | null>(null);
  const tokensQuery = useQuery({
    queryKey: queryKeys.agent(selectedProfileId),
    queryFn: () => fetchAgent(selectedProfileId),
    enabled: Boolean(selectedProfileId),
    retry: false,
  });

  useEffect(() => {
    if (tokensQuery.error instanceof ApiError && tokensQuery.error.status === 401)
      handleUnauthorized();
  }, [tokensQuery.error, handleUnauthorized]);

  useEffect(() => {
    setNewToken("");
  }, [selectedProfileId]);

  const createMutation = useMutation({
    mutationFn: (tokenName: string) =>
      agentAction(selectedProfileId, "createToken", { name: tokenName }),
    onSuccess: (result) => {
      setNewToken(result.token ?? "");
      setName("");
      void queryClient.invalidateQueries({ queryKey: queryKeys.agent(selectedProfileId) });
    },
    onError: (cause) => {
      if (cause instanceof ApiError && cause.status === 401) handleUnauthorized();
    },
    retry: false,
  });

  const revokeMutation = useMutation({
    mutationFn: (token: AgentToken) =>
      agentAction(selectedProfileId, "revokeToken", { tokenId: token.id }),
    onSuccess: () => {
      setRevokeTarget(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.agent(selectedProfileId) });
    },
    onError: (cause) => {
      if (cause instanceof ApiError && cause.status === 401) handleUnauthorized();
    },
    retry: false,
  });

  const endpoint = tokensQuery.data?.endpoint ?? "";
  const tokens = tokensQuery.data?.tokens ?? [];
  const archived = Boolean(selectedProfile?.archived);
  const error = tokensQuery.error instanceof Error ? tokensQuery.error.message : "";
  const mutationError =
    createMutation.error instanceof Error
      ? createMutation.error.message
      : revokeMutation.error instanceof Error
        ? revokeMutation.error.message
        : "";

  return (
    <div className="pb-10">
      <PageHeader
        title="Agen"
        actions={
          <Button variant="outline" asChild>
            <Link to="/docs" hash="agen">
              Panduan agen
            </Link>
          </Button>
        }
      />
      <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-6 px-4 py-6 md:px-8 md:py-8">
        <p className="max-w-3xl text-sm text-muted-foreground">
          Hubungkan agen AI ke Rekap lewat MCP. Token terikat ke profil aktif, jadi agen hanya
          dapat membaca dan menambah transaksi untuk profil itu.
        </p>
        {error ? <QueryError message={error} onRetry={() => void tokensQuery.refetch()} /> : null}
        {mutationError ? (
          <Alert variant="destructive">
            <CircleAlert />
            <AlertTitle>Perubahan gagal</AlertTitle>
            <AlertDescription>{mutationError}</AlertDescription>
          </Alert>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>Server MCP</CardTitle>
            <CardDescription>Masukkan URL ini ke konfigurasi server MCP di agen.</CardDescription>
            <CardAction>
              {selectedProfile ? <Badge variant="secondary">{selectedProfile.name}</Badge> : null}
            </CardAction>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="agent-endpoint">URL server</FieldLabel>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    id="agent-endpoint"
                    readOnly
                    value={endpoint}
                    className="font-mono text-xs"
                    placeholder="Memuat URL..."
                  />
                  <CopyButton value={endpoint} />
                </div>
                <FieldDescription>
                  Kirim header <InlineCode>Authorization: Bearer TOKEN</InlineCode> pada setiap
                  permintaan.
                </FieldDescription>
              </Field>
            </FieldGroup>
          </CardContent>
        </Card>

        <div className="grid gap-5 lg:grid-cols-[1.35fr_1fr]">
          <Card>
            <CardHeader>
              <CardTitle>Token akses</CardTitle>
              <CardDescription>Buat satu token untuk setiap agen yang memakai profil ini.</CardDescription>
              <CardAction>
                <Badge variant="outline">{tokens.length} token</Badge>
              </CardAction>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {newToken ? (
                <Alert>
                  <KeyRound />
                  <AlertTitle>Salin token sekarang</AlertTitle>
                  <AlertDescription>
                    <p>Token ini tidak ditampilkan lagi setelah halaman ditutup.</p>
                    <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
                      <code className="min-w-0 flex-1 break-all rounded-md border border-border bg-secondary/60 px-2 py-1.5 font-mono text-xs">
                        {newToken}
                      </code>
                      <CopyButton value={newToken} />
                    </div>
                  </AlertDescription>
                </Alert>
              ) : null}
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  createMutation.mutate(name.trim() || "Agen");
                }}
              >
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="agent-token-name">Nama token</FieldLabel>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Input
                        id="agent-token-name"
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        placeholder="Agen dapur"
                        maxLength={60}
                      />
                      <Button
                        type="submit"
                        disabled={!selectedProfile || archived || createMutation.isPending}
                      >
                        <Plus />
                        Buat token
                      </Button>
                    </div>
                    <FieldDescription>
                      {archived
                        ? "Profil ini diarsipkan. Pulihkan profil untuk membuat token."
                        : "Beri nama yang jelas agar mudah dicabut nanti."}
                    </FieldDescription>
                  </Field>
                </FieldGroup>
              </form>
              {tokens.length ? (
                <ul className="divide-y border-t">
                  {tokens.map((token) => (
                    <li
                      key={token.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{token.name}</p>
                        <p className="text-xs text-muted-foreground">
                          Dibuat {formatDate(token.created_at)} ·{" "}
                          {token.last_used_at
                            ? `terakhir dipakai ${formatDate(token.last_used_at)}`
                            : "belum dipakai"}
                        </p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={revokeMutation.isPending}
                        onClick={() => {
                          revokeMutation.reset();
                          setRevokeTarget(token);
                        }}
                      >
                        <Trash2 />
                        Cabut
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">Belum ada token untuk profil ini.</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Cara pakai</CardTitle>
              <CardDescription>Alur singkat untuk agen.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4 text-sm">
              <ol className="flex flex-col gap-3">
                <li className="flex gap-3">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-xs font-semibold text-primary">
                    1
                  </span>
                  <span>Tambah server MCP dengan URL dan token di halaman ini.</span>
                </li>
                <li className="flex gap-3">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-xs font-semibold text-primary">
                    2
                  </span>
                  <span>
                    Minta agen memanggil <InlineCode>list_categories</InlineCode> sebelum
                    mencatat.
                  </span>
                </li>
                <li className="flex gap-3">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-xs font-semibold text-primary">
                    3
                  </span>
                  <span>
                    Kirim foto struk. Agen membaca setiap item, lalu memanggil{" "}
                    <InlineCode>add_expenses</InlineCode> dengan satu baris per item.
                  </span>
                </li>
              </ol>
              <div className="rounded-xl border border-border bg-secondary/40 p-3">
                <p className="text-xs font-medium">Alat yang tersedia</p>
                <ul className="mt-2 space-y-1.5 text-xs text-muted-foreground">
                  <li>
                    <InlineCode>list_categories</InlineCode> kategori dan deskripsinya.
                  </li>
                  <li>
                    <InlineCode>add_expense</InlineCode> satu transaksi.
                  </li>
                  <li>
                    <InlineCode>add_expenses</InlineCode> 1 sampai 100 transaksi sekaligus.
                  </li>
                  <li>
                    <InlineCode>search_expenses</InlineCode> cari item dan tanggal.
                  </li>
                  <li>
                    <InlineCode>spending_summary</InlineCode> total per periode.
                  </li>
                </ul>
              </div>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Prompt agen</CardTitle>
            <CardDescription>
              Pilih agen, lalu salin prompt. Buat token dulu agar token masuk ke prompt. Prompt
              ini berisi token. Jangan bagikan.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Tabs defaultValue="hermes" className="gap-4">
              <TabsList className="grid w-full grid-cols-4">
                {agentSetups.map((setup) => (
                  <TabsTrigger
                    key={setup.value}
                    value={setup.value}
                    className="text-xs sm:text-sm"
                  >
                    {setup.label}
                  </TabsTrigger>
                ))}
              </TabsList>
              {agentSetups.map((setup) => {
                const prompt = setup.build(endpoint || "<URL server>", newToken || "<TOKEN>");
                return (
                  <TabsContent key={setup.value} value={setup.value}>
                    <div className="flex flex-col gap-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <p className="min-w-0 text-sm font-medium">{setup.instruction}</p>
                        <CopyButton value={endpoint ? prompt : ""} />
                      </div>
                      <div className="overflow-hidden rounded-xl border border-border bg-secondary/40">
                        <pre className="whitespace-pre-wrap break-words p-4 font-mono text-xs leading-5">
                          <code>{prompt}</code>
                        </pre>
                      </div>
                    </div>
                  </TabsContent>
                );
              })}
            </Tabs>
          </CardContent>
        </Card>
      </div>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setRevokeTarget(null);
            revokeMutation.reset();
          }
        }}
        title="Cabut token?"
        description={
          revokeTarget
            ? `Agen yang memakai token ${revokeTarget.name} tidak dapat mengakses Rekap lagi.`
            : ""
        }
        confirmLabel="Cabut"
        destructive
        pending={revokeMutation.isPending}
        error={revokeMutation.error instanceof Error ? revokeMutation.error.message : ""}
        onConfirm={() => {
          if (revokeTarget) revokeMutation.mutate(revokeTarget);
        }}
      />
    </div>
  );
}
