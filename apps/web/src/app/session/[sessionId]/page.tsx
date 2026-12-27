"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { CircleHelp } from "lucide-react";
import { startTransition, useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  addManualListing,
  confirmListing,
  discardListingInput,
  deleteListing,
  geocodeAddress,
  getSession,
  isClientApiError,
  saveBuyerProfile,
  smartPaste,
} from "@/lib/api";
import type { GeocodeSuggestion, SessionListing } from "@/lib/api";
import { canonicalFloorAreaSqm, convertFloorArea, type FloorAreaUnit } from "@/lib/floor-area";
import { isOnlyLink } from "@/lib/smart-paste";
import { SmartPasteProgress } from "@/components/smart-paste-progress";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PasteHelpDialog } from "@/components/paste-help-dialog";
import { PriorityChips } from "@/components/priority-chips";
import { PRIORITY_WEIGHTS_BY_RANK } from "@/lib/methodology-scoring";
import { FUTURE_VALUE_NAME } from "@/lib/future-value";
import { needsCheck, newFlats, readyFlats } from "@/lib/flat-checks";
import { profileBody, sameChoices, savedChoices, type ProfileTrip } from "@/lib/profile";
import { TripsStep, type TripsStepHandle } from "@/components/trips-step";
import { WorkflowStepper, stepperState, type WorkflowStep } from "@/components/workflow-stepper";

const PRIORITY_VALUES = [
  "FAIR_PRICE",
  "SPACE",
  "LEASE",
  "PUBLIC_TRANSPORT",
  "DRIVING",
  "SCHOOLS",
  "FUTURE_VALUE",
] as const;

const PRIORITY_LABELS: Record<(typeof PRIORITY_VALUES)[number], string> = {
  FAIR_PRICE: "Value for money",
  SPACE: "Space",
  LEASE: "Remaining lease",
  PUBLIC_TRANSPORT: "Public transport connectivity",
  DRIVING: "Driving connectivity",
  SCHOOLS: "School access",
  FUTURE_VALUE: FUTURE_VALUE_NAME,
};

const PRIORITY_DEMO_IDS: Partial<Record<(typeof PRIORITY_VALUES)[number], string>> = {
  FAIR_PRICE: "priority-option-value",
  SPACE: "priority-option-space",
  PUBLIC_TRANSPORT: "priority-option-transport",
};

const PRIORITY_DESCRIPTIONS: Record<(typeof PRIORITY_VALUES)[number], string> = {
  FAIR_PRICE: "How the asking price compares with what similar flats sell for.",
  SPACE: "How big the flat is.",
  LEASE: "How many years are left on the lease.",
  PUBLIC_TRANSPORT: "How easy it is to get around by train and bus.",
  DRIVING: "How quickly you can drive to a major road.",
  SCHOOLS: "How many schools are within 1 km and 2 km.",
  FUTURE_VALUE: "How much money you might make or lose if you buy the flat and sell it after 10 years.",
};

type PriorityValue = (typeof PRIORITY_VALUES)[number];
const isPriority = (value: string): value is PriorityValue => (PRIORITY_VALUES as readonly string[]).includes(value);

const SCHOOL_NAME_PATTERN = /\b(school|college|institution|institute|academy|madrasah|polytechnic)\b/i;
const optionalPositiveNumber = z.preprocess(
  (value) => (value === "" || value == null ? undefined : value),
  z.coerce.number().positive().optional(),
);

const listingSchema = z.object({
  display_name: z.string().optional(),
  address: z.string().min(3).max(255),
  asking_price: z.coerce.number().positive(),
  floor_area_sqm: z.coerce.number().positive(),
  flat_type: z.string().min(2),
  flat_type_raw: z.string().optional(),
  listing_flat_subtype: z.string().optional(),
  flat_model: z.string().optional(),
  storey_range: z.string().optional(),
  remaining_lease_years: optionalPositiveNumber,
});

type TravelHabit = "MAINLY_PUBLIC_TRANSPORT" | "MAINLY_DRIVING" | "BOTH";
type ListingForm = z.infer<typeof listingSchema>;
type SegmentOption<T extends string> = { value: T; label: string };
function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  demoId,
  demoOptionValue,
}: {
  label: string;
  value: T;
  options: SegmentOption<T>[];
  onChange: (value: T) => void;
  demoId?: string;
  demoOptionValue?: T;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            {...(demoId && option.value === (demoOptionValue ?? ("MAINLY_DRIVING" as T)) ? { "data-demo-id": demoId } : {})}
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className={`min-h-11 flex-1 rounded-lg border px-4 text-sm font-medium transition focus:outline-none focus:ring-2 focus:ring-teal-600 focus:ring-offset-2 sm:flex-none ${selected ? "border-teal-700 bg-teal-50 text-teal-900 shadow-sm" : "border-slate-300 bg-white text-slate-700 hover:border-teal-400 hover:bg-slate-50"}`}
          >
            {selected && <span aria-hidden="true">✓ </span>}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function isSchoolSuggestion(suggestion: GeocodeSuggestion) {
  return SCHOOL_NAME_PATTERN.test(`${suggestion.main_text} ${suggestion.description}`);
}

export default function SessionPage() {
  const params = useParams<{ sessionId: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const sessionId = params.sessionId;
  const isDemo = searchParams.get("demo") === "1";
  const qc = useQueryClient();
  const [inputMode, setInputMode] = useState<"manual" | "paste">("paste");
  const [pasteText, setPasteText] = useState("");
  const [listingInputId, setListingInputId] = useState<string | null>(null);
  const [pasteEvidence, setPasteEvidence] = useState<Record<string, Array<{ value: unknown; source_snippet?: string }>>>({});
  const [pasteError, setPasteError] = useState<string | null>(null);
  const pasteInputRef = useRef<HTMLTextAreaElement>(null);
  const pasteHelpButtonRef = useRef<HTMLButtonElement>(null);
  const [pasteHelpOpen, setPasteHelpOpen] = useState(false);
  const manualEntryTabRef = useRef<HTMLButtonElement>(null);
  const smartPasteTabRef = useRef<HTMLButtonElement>(null);
  const pasteGenerationRef = useRef(0);

  const [budget, setBudget] = useState("730000");
  const [travelHabit, setTravelHabit] = useState<TravelHabit>("MAINLY_PUBLIC_TRANSPORT");
  // Nothing is picked until the buyer taps a priority.
  const [priorities, setPriorities] = useState<PriorityValue[]>([]);
  const [trips, setTrips] = useState<ProfileTrip[]>([]);
  const tripsStepRef = useRef<TripsStepHandle>(null);
  const [leaving, setLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);
  const [schoolsMatter, setSchoolsMatter] = useState(false);
  const [namedSchools, setNamedSchools] = useState<string[]>([]);
  const [schoolQuery, setSchoolQuery] = useState("");
  const [schoolSuggestions, setSchoolSuggestions] = useState<GeocodeSuggestion[]>([]);
  const [schoolSearchError, setSchoolSearchError] = useState<string | null>(null);
  const [schoolSearchPending, setSchoolSearchPending] = useState(false);
  const schoolSearchAbortRef = useRef<AbortController | null>(null);
  const [listingSavedMsg, setListingSavedMsg] = useState<string | null>(null);
  const [pasteWarnings, setPasteWarnings] = useState<string[]>([]);
  const [pasteFieldSources, setPasteFieldSources] = useState<Record<string, string>>({});
  const [pasteInitialCanonical, setPasteInitialCanonical] = useState<{ flat_type?: string; flat_model?: string }>({});
  const [floorAreaUnit, setFloorAreaUnit] = useState<FloorAreaUnit>("sqm");
  const [pendingRemoval, setPendingRemoval] = useState<SessionListing | null>(null);
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const addFlatHeadingRef = useRef<HTMLHeadingElement>(null);

  const sessionQuery = useQuery({
    queryKey: ["session", sessionId],
    queryFn: () => getSession(sessionId),
    // A check carries on while the buyer is on this page, so keep the flats' tags up to date.
    refetchInterval: (query) => (query.state.data?.active_job ? 4_000 : false),
  });

  useEffect(() => {
    // Mark this tab as having come through the flats and priorities steps, so the
    // results page doesn't greet it as a comparison reopened from a saved link.
    try {
      window.sessionStorage.setItem(`nearhome:visited:${sessionId}`, "1");
    } catch {
      /* storage blocked */
    }
  }, [sessionId]);

  useEffect(() => {
    // Stop the homepage offering "Continue your previous comparison" for a session that no longer exists.
    if (isClientApiError(sessionQuery.error) && localStorage.getItem("nearhome_session_id") === sessionId) {
      localStorage.removeItem("nearhome_session_id");
    }
  }, [sessionId, sessionQuery.error]);

  const savedListings = sessionQuery.data?.listings ?? [];
  const listingCount = sessionQuery.data?.listing_count ?? 0;
  const listingForm = useForm<ListingForm>({
    resolver: zodResolver(listingSchema),
    mode: "onChange",
    defaultValues: { flat_type: "4 ROOM", storey_range: "" },
  });

  const savedProfile = sessionQuery.data?.buyer_profile;
  const filledFrom = useRef<string | null>(null);
  useEffect(() => {
    if (isDemo || document.body.dataset.demoActive === "true" || !savedProfile) return;
    // Fill the form only when the saved choices changed, so that loading the page's data again never undoes an edit.
    const saved = savedChoices(savedProfile);
    const key = JSON.stringify(profileBody(saved));
    if (filledFrom.current === key) return;
    filledFrom.current = key;
    startTransition(() => {
      setBudget(String(saved.max_budget));
      setTravelHabit(saved.main_transport_mode as TravelHabit);
      setPriorities(saved.priorities.filter(isPriority).slice(0, 3));
      setTrips(saved.trips);
      setSchoolsMatter(saved.schools_matter);
      setNamedSchools(saved.named_schools);
    });
  }, [isDemo, savedProfile]);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("demo") !== "1" && document.body.dataset.demoActive !== "true") return;
    try {
      const saved = JSON.parse(localStorage.getItem("nearhome_interactive_demo_form") ?? "{}") as Record<string, unknown>;
      startTransition(() => {
        setBudget(String(saved.max_budget ?? 730000));
        setTravelHabit(String(saved.main_transport_mode ?? "MAINLY_PUBLIC_TRANSPORT") as TravelHabit);
        setPriorities(Array.isArray(saved.priorities) ? saved.priorities.map(String).filter(isPriority) : []);
        setTrips(saved.important_location ? [saved.important_location as ProfileTrip] : []);
        setSchoolsMatter(Boolean(saved.schools_matter));
        setNamedSchools(Array.isArray(saved.named_schools) ? saved.named_schools.map(String) : []);
      });
    } catch {
      // Ignore an incomplete local demo snapshot and use the form defaults.
    }
  }, []);

  // The step is in the address, so the browser's back button moves between steps too.
  const stepParam = searchParams.get("step");
  const step: WorkflowStep = stepParam === "priorities" || stepParam === "flats"
    ? stepParam === "flats" ? "listings" : "profile"
    : sessionQuery.data?.profile_saved ? "listings" : "profile";
  const sessionLoaded = Boolean(sessionQuery.data);

  useEffect(() => {
    if (isDemo || stepParam || !sessionLoaded) return;
    router.replace(`/session/${sessionId}?step=${step === "profile" ? "priorities" : "flats"}`, { scroll: false });
  }, [isDemo, router, sessionId, sessionLoaded, step, stepParam]);

  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    if (isDemo) return;
    window.scrollTo({ top: 0, behavior: "instant" });
    stepHeadingRef.current?.focus({ preventScroll: true });
  }, [isDemo, step]);

  // A check that ends while the buyer is on this page leaves an older comparison in memory.
  const activeJobId = sessionQuery.data?.active_job?.job_id;
  useEffect(() => {
    if (!activeJobId) return;
    return () => qc.removeQueries({ queryKey: ["comparison", sessionId] });
  }, [activeJobId, qc, sessionId]);

  const pastedOnlyLink = isOnlyLink(pasteText);

  const profileMissing = !priorities.length || !(Number(budget) > 0);

  /** Saves the choices if they changed. */
  async function saveChoices(currentTrips: ProfileTrip[]) {
    const choices = {
      max_budget: Number(budget), main_transport_mode: travelHabit, priorities, trips: currentTrips,
      schools_matter: schoolsMatter, named_schools: namedSchools,
    };
    if (!isDemo && savedProfile && sameChoices(choices, savedChoices(savedProfile))) return;
    await saveBuyerProfile(sessionId, profileBody(choices));
    qc.removeQueries({ queryKey: ["comparison", sessionId] });
    await qc.invalidateQueries({ queryKey: ["session", sessionId] });
  }

  /** Every way out of a step saves it first. Going back and forward never starts a check: only a new flat does. */
  async function goTo(target: WorkflowStep, check = false) {
    if (leaving || profileMissing) return;
    setLeaveError(null);
    setLeaving(true);
    try {
      if (step === "profile" && schoolsMatter && schoolQuery.trim()) {
        throw new Error("Pick your school from the search results, or clear the search, to go on.");
      }
      const currentTrips = tripsStepRef.current ? await tripsStepRef.current.finish() : trips;
      if (!currentTrips) return;
      await saveChoices(currentTrips);
      // The walkthrough changes its own address, so read it from the window.
      const query = new URLSearchParams(isDemo ? window.location.search : "");
      query.delete("step");
      if (target === "compare") {
        if (check) query.set("run", "1");
        router.push(`/session/${sessionId}/comparison${query.size ? `?${query}` : ""}`);
        return;
      }
      setListingSavedMsg(null);
      // The walkthrough goes on to the flats by itself once the priorities are saved.
      if (isDemo && target === "listings" && !stepParam) return;
      if (target === "profile" || !isDemo) query.set("step", target === "profile" ? "priorities" : "flats");
      router.push(`/session/${sessionId}?${query}`, { scroll: false });
    } catch (error) {
      setLeaveError(error instanceof Error ? error.message : "Your choices could not be saved. Please try again.");
    } finally {
      setLeaving(false);
    }
  }

  const flats = sessionQuery.data ?? { listings: [] };
  const readyIds = new Set(readyFlats(flats).map((flat) => flat.listing_id));
  const fresh = newFlats(flats);
  const checkingIds = new Set(sessionQuery.data?.active_job?.listing_ids ?? []);
  const addedMessage = (address: string) => `${address} added.${readyIds.size ? " Your other flats keep their results." : ""}`;

  const addListing = useMutation({
    mutationFn: (values: ListingForm) =>
      addManualListing(sessionId, {
        ...values,
        // The API and all downstream models use square metres as the canonical unit.
        floor_area_sqm: canonicalFloorAreaSqm(values.floor_area_sqm, floorAreaUnit),
      }),
    onSuccess: async (_saved, values) => {
      listingForm.reset({ flat_type: "4 ROOM", storey_range: "" });
      setFloorAreaUnit("sqm");
      setListingSavedMsg(addedMessage(values.address));
      qc.invalidateQueries({ queryKey: ["session", sessionId] });
      qc.invalidateQueries({ queryKey: ["comparison", sessionId] });
    },
  });

  const pasteExtract = useMutation({
    mutationFn: () => smartPaste(sessionId, { sourceType: "text", rawText: pasteText }),
    onMutate: () => {
      setPasteError(null);
      return { generation: pasteGenerationRef.current };
    },
    onSuccess: (data, _variables, context) => {
      if (context?.generation !== pasteGenerationRef.current) return;
      setListingInputId(data.listing_input_id);
      setPasteWarnings(data.extraction_warnings ?? []);
      setPasteFieldSources(data.field_sources ?? {});
      const fields: Record<string, unknown> = data.suggested_values ?? {};
      for (const [k, v] of Object.entries(data.candidates)) {
        if (!fields[k] && v[0]) fields[k] = v[0].value;
      }
      setPasteEvidence(data.evidence_by_field ?? {});
      setPasteInitialCanonical({
        flat_type: fields.flat_type ? String(fields.flat_type) : undefined,
        flat_model: fields.flat_model ? String(fields.flat_model) : undefined,
      });
      listingForm.reset({
        address: String(fields.address ?? ""),
        asking_price: Number(fields.asking_price ?? 0) || undefined,
        floor_area_sqm: Number(fields.floor_area_sqm ?? 0) || undefined,
        flat_type: String(fields.flat_type ?? ""),
        flat_type_raw: String(fields.flat_type_raw ?? fields.flat_type ?? ""),
        listing_flat_subtype: String(fields.listing_flat_subtype ?? ""),
        flat_model: String(fields.flat_model ?? ""),
        storey_range: "",
        remaining_lease_years: fields.remaining_lease_years ? Number(fields.remaining_lease_years) : undefined,
      });
      setInputMode("paste");
    },
    onError: (error, _variables, context) => {
      if (context?.generation === pasteGenerationRef.current) {
        setPasteError(error instanceof Error ? error.message : String(error));
      }
    },
  });

  function resetSmartPaste() {
    pasteGenerationRef.current += 1;
    setPasteText("");
    setListingInputId(null);
    setPasteEvidence({});
    setPasteWarnings([]);
    setPasteFieldSources({});
    setPasteInitialCanonical({});
    setPasteError(null);
    listingForm.reset({ flat_type: "4 ROOM", storey_range: "" });
    setFloorAreaUnit("sqm");
    pasteExtract.reset();
    confirmFromPaste.reset();
    setInputMode("paste");
    requestAnimationFrame(() => pasteInputRef.current?.focus());
  }

  const confirmFromPaste = useMutation({
    mutationFn: (values: ListingForm) =>
      confirmListing(sessionId, {
        listing_input_id: listingInputId,
        raw_listing_subtype: values.listing_flat_subtype || undefined,
        flat_type_source: values.flat_type !== pasteInitialCanonical.flat_type
          ? "user_confirmed"
          : (pasteFieldSources.flat_type ?? "listing_text"),
        flat_model_source: values.flat_model
          ? values.flat_model !== pasteInitialCanonical.flat_model
            ? "user_confirmed"
            : (pasteFieldSources.flat_model ?? "listing_structured_data")
          : undefined,
        storey_source: values.storey_range ? "user" : undefined,
        ...values,
      }),
    onSuccess: async (_saved, values) => {
      resetSmartPaste();
      setListingSavedMsg(addedMessage(values.address));
      qc.invalidateQueries({ queryKey: ["session", sessionId] });
      qc.invalidateQueries({ queryKey: ["comparison", sessionId] });
    },
  });

  const discardSmartPaste = useMutation({
    mutationFn: async () => {
      if (!listingInputId) return;
      await discardListingInput(sessionId, listingInputId);
    },
    onSuccess: () => {
      resetSmartPaste();
    },
    onError: (error) => {
      setPasteError(error instanceof Error ? error.message : "Could not discard this extraction. Please retry.");
    },
  });

  const removeListing = useMutation({
    mutationFn: (listingId: string) => deleteListing(sessionId, listingId),
    onMutate: async (listingId) => {
      await qc.cancelQueries({ queryKey: ["session", sessionId] });
      await qc.cancelQueries({ queryKey: ["comparison", sessionId] });
      const previousSession = qc.getQueryData<Awaited<ReturnType<typeof getSession>>>(["session", sessionId]);
      qc.setQueryData<Awaited<ReturnType<typeof getSession>>>(["session", sessionId], (current) => {
        if (!current) return current;
        const listings = current.listings.filter((listing) => listing.listing_id !== listingId);
        return { ...current, listings, listing_count: listings.length };
      });
      qc.removeQueries({ queryKey: ["comparison", sessionId], exact: true });
      return { previousSession };
    },
    onError: (_error, _listingId, context) => {
      if (context?.previousSession) {
        qc.setQueryData(["session", sessionId], context.previousSession);
      }
    },
    onSuccess: () => {
      setPendingRemoval(null);
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["session", sessionId] });
      qc.invalidateQueries({ queryKey: ["comparison", sessionId] });
    },
  });

  function formatPrice(n: number) {
    return `S$${n.toLocaleString("en-SG")}`;
  }

  function selectInputMode(mode: "manual" | "paste", moveFocus = false) {
    setInputMode(mode);
    if (moveFocus) {
      window.requestAnimationFrame(() => (mode === "manual" ? manualEntryTabRef : smartPasteTabRef).current?.focus());
    }
  }

  function changeFloorAreaUnit(nextUnit: FloorAreaUnit) {
    if (nextUnit === floorAreaUnit) return;
    const currentArea = listingForm.getValues("floor_area_sqm");
    if (typeof currentArea === "number" && Number.isFinite(currentArea) && currentArea > 0) {
      listingForm.setValue("floor_area_sqm", convertFloorArea(currentArea, floorAreaUnit, nextUnit), { shouldValidate: true });
    }
    setFloorAreaUnit(nextUnit);
  }

  function selectSchool(place: GeocodeSuggestion) {
    const schoolName = place.main_text.trim();
    if (!schoolName) return;
    if (namedSchools.some((school) => school.localeCompare(schoolName, undefined, { sensitivity: "accent" }) === 0)) {
      setSchoolSearchError("That school is already selected.");
      return;
    }
    setNamedSchools((schools) => [...schools, schoolName]);
    setSchoolQuery("");
    setSchoolSuggestions([]);
    setSchoolSearchError(null);
  }

  useEffect(() => {
    const query = schoolQuery.trim();
    schoolSearchAbortRef.current?.abort();
    schoolSearchAbortRef.current = null;

    if (query.length < 2) {
      setSchoolSuggestions([]);
      setSchoolSearchPending(false);
      return;
    }

    const controller = new AbortController();
    schoolSearchAbortRef.current = controller;
    const timeout = window.setTimeout(() => {
      setSchoolSearchPending(true);
      geocodeAddress(query, controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return;
          const suggestions = result.suggestions.filter(isSchoolSuggestion);
          setSchoolSuggestions(suggestions);
          setSchoolSearchError(
            suggestions.length > 0
              ? null
              : "No matching Singapore school was found. Choose a result instead of entering a name manually.",
          );
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setSchoolSuggestions([]);
          setSchoolSearchError(error instanceof Error ? error.message : "School search failed. Please retry.");
        })
        .finally(() => {
          if (!controller.signal.aborted) setSchoolSearchPending(false);
        });
    }, 350);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
      if (schoolSearchAbortRef.current === controller) schoolSearchAbortRef.current = null;
    };
  }, [schoolQuery]);

  const bar = stepperState({
    priorities: priorities.length, trips: trips.length, flats: listingCount,
    fresh: fresh.length, ready: readyIds.size, checking: Boolean(activeJobId),
  });
  const flatsShort = 2 - listingCount;
  const cannotGoOn = profileMissing
    ? "Add your budget and at least one priority to go on."
    : step === "listings" && flatsShort > 0 ? `Add ${flatsShort} more flat${flatsShort === 1 ? "" : "s"} to compare.` : null;

  // The one way forward: always "Next", at the bottom. Words appear only when something is missing.
  const nextButton = (
    <div className="nh-next">
      {cannotGoOn ? <p id="next-reason">{cannotGoOn}</p> : leaveError && <p className="is-error" role="alert">{leaveError}</p>}
      <button
        type="button"
        data-demo-id={step === "profile" ? "save-profile" : "run-comparison"}
        className="nh-primary"
        disabled={Boolean(cannotGoOn) || leaving}
        aria-describedby={cannotGoOn ? "next-reason" : undefined}
        onClick={() => void (step === "profile" ? goTo("listings") : goTo("compare", isDemo || needsCheck(flats)))}
      >
        Next →
      </button>
    </div>
  );

  if (sessionQuery.isPending) {
    return <div className="nh-workflow-grid"><p className="nh-card text-sm text-slate-600" role="status">Loading your comparison…</p></div>;
  }

  if (sessionQuery.isError) {
    const notFound = isClientApiError(sessionQuery.error);
    return (
      <div className="nh-workflow-grid space-y-4 py-8 sm:py-10">
        <Link href="/" className="nh-back">← Back</Link>
        <section className="nh-card space-y-3" role="alert">
          <h2 className="text-2xl font-bold tracking-tight text-blue-950">
            {notFound ? "This comparison could not be found" : "Unable to load this comparison"}
          </h2>
          <p className="text-sm text-slate-600">
            {notFound
              ? "The link may be incorrect, or the comparison is no longer available. Start a new comparison to continue."
              : String(sessionQuery.error.message)}
          </p>
          {notFound ? (
            <Link href="/#start-comparison" className="nh-primary inline-flex">Start a new comparison</Link>
          ) : (
            <button type="button" className="nh-primary" onClick={() => void sessionQuery.refetch()}>Try again</button>
          )}
        </section>
      </div>
    );
  }

  return (
    <>
    <WorkflowStepper current={step} {...bar} onGo={isDemo ? undefined : (target) => void goTo(target)} />
    <div className="nh-workflow-grid flex flex-col gap-5 py-8 sm:py-10">
      <div className="order-0">
        {step === "listings" && <button type="button" className="nh-back mb-4" onClick={() => void goTo("profile")}>← Back to your priorities</button>}
        <p className="nh-section-kicker">Step {step === "profile" ? "1" : "2"} of 3</p>
        <h2 ref={stepHeadingRef} tabIndex={-1} className="mt-1 text-3xl font-bold tracking-tight text-blue-950 focus:outline-none">{step === "profile" ? "What matters most to you?" : listingCount < 2 ? "Add the flats you're looking at" : "Your flats"}</h2>
        <p className="mt-1 max-w-2xl text-slate-600">
          {step === "profile"
            ? readyIds.size > 1 ? "Change anything you like. Your comparison is kept." : "About a minute. You can change all of this later."
            : listingCount >= 5 ? "Five is the most you can add." : `Add 2 to 5 flats.${listingCount > 1 ? ` There's room for ${5 - listingCount} more.` : ""}`}
        </p>
      </div>

      {step === "profile" && (
        <div id="buyer-profile" className="grid gap-5">
          <section className="nh-card nh-step-card" aria-labelledby="decision-priorities-heading">
            <h3 id="decision-priorities-heading">Pick up to three, most important first</h3>
            <p>Your first pick counts most ({Math.round(PRIORITY_WEIGHTS_BY_RANK[0] * 100)}%, then {Math.round(PRIORITY_WEIGHTS_BY_RANK[1] * 100)}% and {Math.round(PRIORITY_WEIGHTS_BY_RANK[2] * 100)}%).</p>
            <div data-demo-id="priority-ranking">
              <PriorityChips
                priorities={priorities}
                options={PRIORITY_VALUES.map((value) => ({
                  value,
                  label: PRIORITY_LABELS[value],
                  description: PRIORITY_DESCRIPTIONS[value],
                  demoId: PRIORITY_DEMO_IDS[value],
                }))}
                onChange={(next) => setPriorities(next as PriorityValue[])}
              />
              {priorities.includes("FUTURE_VALUE") && priorities.includes("LEASE") && (
                <p className="mt-2 text-sm text-slate-600">{FUTURE_VALUE_NAME} already includes the lease, so picking both counts it twice.</p>
              )}
            </div>
          </section>
          <section className="nh-card nh-step-pair" aria-label="Budget and travel">
            <div className="nh-step-card">
              <h3 id="budget-heading">The most you&apos;d pay</h3>
              <p>We&apos;ll show how far each flat is over or under.</p>
              <label className="flex max-w-xs items-center gap-2">
                <span className="text-lg font-semibold text-slate-700" aria-hidden="true">$</span>
                <input type="number" inputMode="numeric" min={1} aria-label="The most you'd pay, in Singapore dollars" className="nh-input mt-0" data-demo-id="budget" value={budget} onChange={(event) => setBudget(event.target.value)} />
              </label>
            </div>
            <div className="nh-step-card">
              <h3 id="transport-mode-heading">How do you usually get around?</h3>
              <p>This only changes what we put first.</p>
              <SegmentedControl
                label="How do you usually get around?"
                value={travelHabit}
                options={[
                  { value: "MAINLY_PUBLIC_TRANSPORT", label: "Mostly public transport" },
                  { value: "MAINLY_DRIVING", label: "Mostly driving" },
                  { value: "BOTH", label: "Both" },
                ]}
                demoId="transport-both"
                demoOptionValue="BOTH"
                onChange={setTravelHabit}
              />
            </div>
          </section>
          <TripsStep trips={trips} onChange={setTrips} ref={tripsStepRef} />
          <section className="nh-card" aria-labelledby="schools-preference-heading">
            <div className="flex items-start justify-between gap-3">
              <label className="flex cursor-pointer items-start gap-3" id="schools-preference-heading">
                <input aria-label="Schools you care about" data-demo-id="schools-toggle" className="mt-1 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600" type="checkbox" checked={schoolsMatter} onChange={(e) => setSchoolsMatter(e.target.checked)} />
                <span><span className="block text-base font-semibold text-slate-900">Schools you care about <span className="font-normal text-slate-500">· optional</span></span><span className="mt-1 block text-sm text-slate-600">We&apos;ll show the distance and whether it&apos;s within 1 or 2 km.</span></span>
              </label>
            </div>
          {schoolsMatter && (
            <section className="mt-4 block border-t border-slate-200 pt-4 text-sm" aria-labelledby="named-schools-heading">
              <h4 id="named-schools-heading" className="font-medium">Named schools</h4>
              <p className="mt-1 text-xs text-slate-500">Search Singapore schools and select a confirmed OneMap result. Manual school names cannot be saved.</p>
              {namedSchools.length > 0 && (
                <ul className="mt-2 space-y-2" aria-label="Selected named schools">
                  {namedSchools.map((school) => (
                    <li key={school} className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2">
                      <span>{school}</span>
                      <button type="button" className="text-sm text-slate-700 underline" aria-label={`Remove ${school}`} onClick={() => setNamedSchools((schools) => schools.filter((value) => value !== school))}>Remove</button>
                    </li>
                  ))}
                </ul>
              )}
              {namedSchools.length < 10 && (
                <div className="mt-2">
                  <label className="nh-label">
                    Search for a named school
                    <input
                      className="nh-input"
                      data-demo-id="school-query"
                      aria-describedby={schoolSearchError ? "school-search-error" : undefined}
                      placeholder="e.g. Raffles Institution"
                      value={schoolQuery}
                      onChange={(event) => {
                        setSchoolQuery(event.target.value);
                        setSchoolSearchError(null);
                      }}
                    />
                  </label>
                  {schoolSearchPending && <p className="mt-1 text-xs text-slate-500">Searching Singapore schools…</p>}
                  {schoolSuggestions.length > 0 && (
                    <ul className="mt-2 rounded border bg-white text-sm" aria-label="Named school search results">
                      {schoolSuggestions.map((suggestion) => (
                        <li key={suggestion.place_id}>
                          <button type="button" data-demo-id="school-suggestion" className="w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => selectSchool(suggestion)}>
                            <span className="block font-medium">{suggestion.main_text}</span>
                            <span className="block text-xs text-slate-500">{suggestion.description}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {schoolSearchError && <p className="mt-1 text-xs text-red-700" role="alert" id="school-search-error">{schoolSearchError}</p>}
                </div>
              )}
            </section>
          )}
          </section>
          {nextButton}
        </div>
      )}

      {step === "listings" && (
        <section className="nh-card order-2 border-blue-100" aria-labelledby="saved-listings-heading">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 id="saved-listings-heading" className="text-lg font-semibold text-blue-950">
              Your shortlist, {savedListings.length} of 5
            </h3>
          </div>
          {savedListings.length === 0 && <p className="mt-3 text-sm text-slate-600">No flats yet. Paste your first listing below.</p>}
          {listingSavedMsg && (
            <p className="mt-2 text-sm text-green-700" role="status">{listingSavedMsg}</p>
          )}
          {savedListings.length > 0 && <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {savedListings.map((l) => (
              <li key={l.listing_id} className={`flex flex-col justify-between rounded-xl border bg-white p-4 text-sm ${readyIds.size && !readyIds.has(l.listing_id) ? "border-[var(--pine)]" : "border-slate-200"}`}>
                <div>
                  {checkingIds.has(l.listing_id)
                    ? <span className="nh-flat-tag is-new">Checking now</span>
                    : readyIds.has(l.listing_id)
                      ? <span className="nh-flat-tag">✓ Checked</span>
                      : readyIds.size > 0 && <span className="nh-flat-tag is-new">New, not checked yet</span>}
                  <p className="font-medium text-slate-900">{l.display_name || l.address}</p>
                  {l.display_name && l.display_name !== l.address && <p className="text-slate-600">{l.address}</p>}
                  <p className="mt-1 text-slate-700">
                    {formatPrice(l.asking_price)} · {l.floor_area_sqm} sqm · {l.flat_type}
                  </p>
                </div>
                <button
                  type="button"
                  className="mt-4 self-start rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-600 hover:border-red-300 hover:text-red-700 disabled:opacity-50"
                  aria-label={`Remove flat ${l.address}`}
                  onClick={() => {
                    removeListing.reset();
                    setPendingRemoval(l);
                  }}
                  disabled={removeListing.isPending}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>}
        </section>
      )}

      {step === "listings" && listingCount < 5 && (
        <section className="nh-card order-3 border-blue-100" aria-labelledby="add-flat-heading">
          <h3 ref={addFlatHeadingRef} tabIndex={-1} id="add-flat-heading" className="text-lg font-semibold text-blue-950">
            {listingCount === 0 ? "Add your first flat" : "Add another flat"}
          </h3>
          <div className="mt-4 grid overflow-hidden rounded-xl border border-blue-100 bg-slate-50 sm:grid-cols-2" role="tablist" aria-label="How to add a flat">
            <button ref={smartPasteTabRef} type="button" role="tab" aria-selected={inputMode === "paste"} aria-controls="smart-paste-panel" id="smart-paste-text-tab" className={`nh-tab justify-center rounded-none border-b sm:border-b-0 sm:border-r ${inputMode === "paste" ? "nh-tab-active" : ""}`} onClick={() => selectInputMode("paste")}>Paste the page <span className="ml-2 rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-800">Recommended</span></button>
            <button ref={manualEntryTabRef} type="button" role="tab" aria-selected={inputMode === "manual"} aria-controls="manual-listing-form" id="manual-entry-tab" className={`nh-tab justify-center rounded-none ${inputMode === "manual" ? "nh-tab-active" : ""}`} onClick={() => selectInputMode("manual")}>Type it in</button>
          </div>

          {inputMode === "paste" && !listingInputId && (
            <div id="smart-paste-panel" role="tabpanel" aria-labelledby="smart-paste-text-tab" className="mt-5 max-w-3xl space-y-3">
              <div>
                <p className="text-sm text-slate-700">Open the listing, select all, copy, and paste it here. Messy is fine.</p>
                <button
                  ref={pasteHelpButtonRef}
                  type="button"
                  className="mt-1 inline-flex items-center gap-1.5 text-sm font-semibold text-teal-700 hover:underline"
                  onClick={() => setPasteHelpOpen(true)}
                >
                  <CircleHelp size={16} aria-hidden="true" />
                  Show me how, in 4 steps
                </button>
              </div>
              <textarea
                ref={pasteInputRef}
                data-demo-id="listing-text"
                aria-label="Listing text"
                className="nh-textarea h-40 font-mono"
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder="Paste the full listing page here…"
              />
              {pastedOnlyLink && (
                <p className="text-sm text-amber-900" role="status">
                  That is only a link. Open the listing, select all, copy, and paste the whole page here instead.
                </p>
              )}
              <button type="button" data-demo-id="add-flat" className="nh-primary" onClick={() => pasteExtract.mutate()} disabled={pasteExtract.isPending || !pasteText.trim() || pastedOnlyLink}>
                {pasteExtract.isPending ? "Reading…" : "Read this listing"}
              </button>
              <SmartPasteProgress active={pasteExtract.isPending} />
              {pasteError && (
                <p className="text-sm text-red-600" role="alert">{pasteError}</p>
              )}
            </div>
          )}

          {inputMode === "paste" && listingInputId && pasteWarnings.length > 0 && (
            <div className="mt-3 rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              {pasteWarnings.map((w, i) => (
                <p key={i}>{w}</p>
              ))}
            </div>
          )}

          {(inputMode === "manual" || listingInputId) && (
            <form
              id="manual-listing-form"
              role="tabpanel"
              aria-labelledby="manual-entry-tab"
              className="mt-5 grid gap-5 md:grid-cols-2"
              onSubmit={listingForm.handleSubmit((v) =>
                listingInputId ? confirmFromPaste.mutate(v) : addListing.mutate(v),
              )}
            >
              {listingInputId && (
                <>
                  <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-teal-100 bg-teal-50/60 p-3">
                    <p className="text-sm text-teal-900"><span className="font-semibold">Check these details.</span> We read them from the listing. Fix anything that looks wrong.</p>
                  </div>
                  {Object.keys(pasteEvidence).length > 0 && (
                    <div className="md:col-span-2 rounded border border-slate-200 bg-slate-50 p-3 text-xs">
                      <p className="font-medium text-slate-700">Source evidence</p>
                      <ul className="mt-2 space-y-2">
                        {Object.entries(pasteEvidence).map(([field, items]) => (
                          <li key={field}>
                            <span className="font-medium capitalize">{field.replace(/_/g, " ")}:</span>{" "}
                            {items.map((item, i) => (
                              <span key={i} className="text-slate-600">
                                {String(item.value)}
                                {item.source_snippet ? ` (“${item.source_snippet.slice(0, 60)}…”)` : ""}
                                {i < items.length - 1 ? "; " : ""}
                              </span>
                            ))}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
              <label className="nh-label md:col-span-2">
                Address <span className="text-red-700">*</span>
                <input className="nh-input" {...listingForm.register("address")} />
              </label>
              <label className="nh-label">
                Asking price <span className="text-red-700">*</span>
                <input type="number" inputMode="numeric" className="nh-input" {...listingForm.register("asking_price")} />
              </label>
              <label className="nh-label">
                Floor area ({listingInputId ? "sqm" : floorAreaUnit === "sqm" ? "sqm" : "sq ft"}) <span className="text-red-700">*</span>
                <input type="number" inputMode="decimal" step="0.1" className="nh-input" {...listingForm.register("floor_area_sqm")} />
                {!listingInputId && (
                  <>
                    <span className="mt-2 flex rounded-lg border border-slate-200 bg-white p-1" role="group" aria-label="Floor area unit">
                      <button type="button" className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium ${floorAreaUnit === "sqm" ? "bg-teal-700 text-white" : "text-slate-700 hover:bg-slate-50"}`} aria-pressed={floorAreaUnit === "sqm"} onClick={() => changeFloorAreaUnit("sqm")}>sqm</button>
                      <button type="button" className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium ${floorAreaUnit === "sqft" ? "bg-teal-700 text-white" : "text-slate-700 hover:bg-slate-50"}`} aria-pressed={floorAreaUnit === "sqft"} onClick={() => changeFloorAreaUnit("sqft")}>sq ft</button>
                    </span>
                    <span className="nh-helper">NearHome converts square feet to square metres before saving and calculating your comparison.</span>
                  </>
                )}
              </label>
              <label className="nh-label">
                Flat type <span className="text-red-700">*</span>
                <input className="nh-input" placeholder="e.g. 4 ROOM" {...listingForm.register("flat_type")} />
                <span className="nh-helper">The broad HDB type, such as 3 ROOM, 4 ROOM or 5 ROOM.</span>
              </label>
              <label className="nh-label">
                Listing subtype <span className="font-normal text-slate-500">(optional)</span>
                <input className="nh-input" placeholder="e.g. 4A, 5STD" {...listingForm.register("listing_flat_subtype")} />
                <span className="nh-helper">A listing-specific code. It is different from the HDB flat model.</span>
              </label>
              <label className="nh-label">
                HDB flat model <span className="font-normal text-slate-500">(optional)</span>
                <input className="nh-input" placeholder="e.g. Model A" {...listingForm.register("flat_model")} />
                {pasteFieldSources.flat_model === "derived_from_subtype" && listingForm.watch("listing_flat_subtype") && (
                  <span className="mt-1 block text-xs text-slate-500">
                    Derived from listing subtype “{listingForm.watch("listing_flat_subtype")}”. Review or edit before saving.
                  </span>
                )}
              </label>
              <label className="nh-label">
                Storey range <span className="font-normal text-slate-500">(optional)</span>
                <select className="nh-select" {...listingForm.register("storey_range")}>
                  <option value="">Not provided</option>
                  {[
                    "01–03", "04–06", "07–09", "10–12", "13–15", "16–18", "19–21", "22–24", "25+",
                  ].map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
                <span className="nh-helper">Storey is entered by you only; Smart Paste never fills it.</span>
              </label>
              <label className="nh-label">
                Remaining lease (years) <span className="font-normal text-slate-500">(optional)</span>
                <input type="number" inputMode="decimal" step="0.1" data-demo-id="flag-lease" className={`nh-input ${listingInputId && !listingForm.watch("remaining_lease_years") ? "border-amber-500 ring-2 ring-amber-300" : ""}`} {...listingForm.register("remaining_lease_years")} />
                {listingInputId && !listingForm.watch("remaining_lease_years") && <span className="mt-1 block text-xs font-semibold text-amber-800">⚠ Not found in the pasted listing. Check it, or leave blank.</span>}
                <span className="nh-helper">Leave blank if it is not known; NearHome can estimate it from transaction evidence.</span>
              </label>
              <div className="md:col-span-2 flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 pt-5">
                <button
                  type="submit"
                  data-demo-id="confirm-listing"
                  className="nh-primary"
                  disabled={addListing.isPending || confirmFromPaste.isPending || !listingForm.formState.isValid}
                >
                  {listingInputId
                    ? confirmFromPaste.isPending
                      ? "Confirming…"
                      : "Add to my shortlist"
                    : addListing.isPending
                      ? "Adding…"
                      : "Add to my shortlist"}
                </button>
                {listingInputId && (
                  <button
                    type="button"
                    className="nh-secondary"
                    onClick={() => discardSmartPaste.mutate()}
                    disabled={discardSmartPaste.isPending || confirmFromPaste.isPending}
                  >
                    {discardSmartPaste.isPending ? "Discarding…" : "Discard listing"}
                  </button>
                )}
                {(addListing.isError || confirmFromPaste.isError) && (
                  <p className="text-sm text-red-600" role="alert">
                    {String((addListing.error ?? confirmFromPaste.error)?.message)}
                  </p>
                )}
                {discardSmartPaste.isError && (
                  <p className="text-sm text-red-600" role="alert">{pasteError}</p>
                )}
                {!listingForm.formState.isValid && !addListing.isPending && !confirmFromPaste.isPending && <p className="mr-auto text-xs text-slate-500">Complete the required address, price, area and flat type to add this flat.</p>}
              </div>
            </form>
          )}
        </section>
      )}

      {step === "listings" && <div className="order-4">{nextButton}</div>}

      <ConfirmDialog
        open={pendingRemoval !== null}
        title={pendingRemoval ? `Remove ${pendingRemoval.display_name || pendingRemoval.address}?` : ""}
        message={pendingRemoval && readyIds.has(pendingRemoval.listing_id) ? "Its results go too. If you add it back later, we'll check it again. Your other flats aren't affected." : "It hasn't been checked yet."}
        pending={removeListing.isPending}
        error={removeListing.isError ? removeListing.error.message : null}
        onCancel={() => {
          removeListing.reset();
          setPendingRemoval(null);
        }}
        onConfirm={() => {
          if (pendingRemoval) removeListing.mutate(pendingRemoval.listing_id);
        }}
        fallbackFocusRef={addFlatHeadingRef}
      />
      <PasteHelpDialog
        open={pasteHelpOpen}
        onClose={() => setPasteHelpOpen(false)}
        returnFocusRef={pasteHelpButtonRef}
      />
    </div>
    </>
  );
}
