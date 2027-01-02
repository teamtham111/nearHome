import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { createSession } from "@/lib/api";

/** Starts a new comparison and opens it. */
export function useStartComparison() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: createSession,
    onMutate: () => setError(null),
    onSuccess: (data) => {
      if (new URLSearchParams(window.location.search).get("demo") !== "1" && document.body.dataset.demoActive !== "true") {
        localStorage.setItem("nearhome_session_id", data.session_id);
      }
      router.push(`/session/${data.session_id}`);
    },
    onError: (failure) => setError(failure instanceof Error ? failure.message : "Could not create a comparison."),
  });
  return { start: () => create.mutate(), pending: create.isPending, error, label: create.isPending ? "Getting things ready…" : "Start comparing your flats" };
}
