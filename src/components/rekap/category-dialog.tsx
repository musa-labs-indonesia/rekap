import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, postAction } from "./api";
import type { Category } from "./api";
import { queryKeys } from "./query-keys";

export function CategoryDialog({
  open,
  onOpenChange,
  profileId,
  category,
  onUnauthorized,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profileId: string;
  category?: Category | null;
  onUnauthorized: () => void;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: (values: { name: string; description: string }) =>
      postAction(profileId, category ? "renameCategory" : "createCategory", {
        ...(category ? { categoryId: category.id } : {}),
        name: values.name,
        description: values.description,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.spendProfile(profileId) });
      onOpenChange(false);
    },
    onError: (cause) => {
      if (cause instanceof ApiError && cause.status === 401) onUnauthorized();
    },
    retry: false,
  });

  useEffect(() => {
    if (!open) return;
    setError("");
    mutation.reset();
  }, [open, category]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    mutation.mutate({
      name: String(form.get("name") ?? ""),
      description: String(form.get("description") ?? ""),
    });
  }

  function handleOpenChange(value: boolean) {
    if (!value) {
      setError("");
      mutation.reset();
    }
    onOpenChange(value);
  }

  const shownError = error || (mutation.error instanceof Error ? mutation.error.message : "");

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{category ? "Ubah kategori" : "Kategori baru"}</DialogTitle>
          <DialogDescription>
            {category
              ? "Perubahan nama dan deskripsi juga terlihat oleh agen."
              : "Kategori dapat dipilih untuk transaksi baru. Nama yang pernah dihapus akan diaktifkan kembali."}
          </DialogDescription>
        </DialogHeader>
        {shownError ? (
          <Alert variant="destructive">
            <CircleAlert />
            <AlertTitle>Tidak dapat disimpan</AlertTitle>
            <AlertDescription>{shownError}</AlertDescription>
          </Alert>
        ) : null}
        <form id="category-form" key={category?.id ?? "new"} onSubmit={submit}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="category-name">Nama kategori</FieldLabel>
              <Input
                id="category-name"
                name="name"
                defaultValue={category?.name}
                required
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="category-description">Deskripsi untuk agen</FieldLabel>
              <Textarea
                id="category-description"
                name="description"
                defaultValue={category?.description ?? ""}
                maxLength={500}
              />
              <FieldDescription>
                Jelaskan isi kategori agar agen dapat memilih kategori yang tepat saat membaca struk.
              </FieldDescription>
            </Field>
          </FieldGroup>
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" form="category-form" disabled={mutation.isPending}>
            Simpan
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
