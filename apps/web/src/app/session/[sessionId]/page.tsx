"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { CircleHelp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  addManualListing,
  confirmListing,
  discardListingInput,
  deleteListing,
  geocodeAddress,
  isGoogleOption,
  resolvePlace,
  searchPlaces,
  getSession,
  isClientApiError,
  saveBuyerProfile,
  smartPaste,
} from "@/lib/api";
import type { GeocodeSuggestion, PlaceOption, SessionListing } from "@/lib/api";
import { canonicalFloorAreaSqm, convertFloorArea, type FloorAreaUnit } from "@/lib/floor-area";
import { isOnlyLink } from "@/lib/smart-paste";
import { SmartPasteProgress } from "@/components/smart-paste-progress";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PasteHelpDialog } from "@/components/paste-help-dialog";
import { PriorityChips } from "@/components/priority-chips";
import { PRIORITY_WEIGHTS_BY_RANK } from "@/lib/methodology-scoring";
import { FUTURE_VALUE_NAME } from "@/lib/future-value";
import { WorkflowStepper } from "@/components/workflow-stepper";

const PRIORITY_VALUES = [
  "AFFORDABILITY",
  "SPACE",
  "LEASE",
  "PUBLIC_TRANSPORT",
  "DRIVING",
  "SCHOOLS",
  "FAIR_PRICE",
  "FUTURE_VALUE",
] as const;

const PRIORITY_LABELS: Record<(typeof PRIORITY_VALUES)[number], string> = {
  AFFORDABILITY: "Price vs budget",
  SPACE: "Space",
  LEASE: "Lease left",
  PUBLIC_TRANSPORT: "Public transport",
  DRIVING: "Driving",
  SCHOOLS: "Schools",
  FAIR_PRICE: "Market estimate",
  FUTURE_VALUE: FUTURE_VALUE_NAME,
};

const PRIORITY_DEMO_IDS: Partial<Record<(typeof PRIORITY_VALUES)[number], string>> = {
  AFFORDABILITY: "priority-option-affordability",
  SPACE: "priority-option-space",
  PUBLIC_TRANSPORT: "priority-option-transport",
};

const PRIORITY_DESCRIPTIONS: Record<(typeof PRIORITY_VALUES)[number], string> = {
  AFFORDABILITY: "How well the asking price fits your budget.",
  SPACE: "How big the flat is.",
  LEASE: "How many years are left on the lease.",
  PUBLIC_TRANSPORT: "How easy it is to get around by train and bus.",
  DRIVING: "How quickly you can drive to a major road.",
  SCHOOLS: "How many schools are within 1 km and 2 km.",
  FAIR_PRICE: "How fair the asking price is, compared with what similar flats sell for.",
  FUTURE_VALUE: "How much the flat is likely to gain on its market estimate over 10 years.",
};

type PriorityValue = (typeof PRIORITY_VALUES)[number];

const SCHOOL_NAME_PATTERN = /\b(school|college|institution|institute|academy|madrasah|polytechnic)\b/i;
const priorityValueSchema = z.enum(PRIORITY_VALUES);
const optionalPrioritySchema = z.union([priorityValueSchema, z.literal("")]);
const optionalPositiveNumber = z.preprocess(
  (value) => (value === "" || value == null ? undefined : value),
  z.coerce.number().positive().optional(),
);

const profileSchema = z.object({
  max_budget: z.coerce.number().positive(),
  main_transport_mode: z.enum(["MAINLY_PUBLIC_TRANSPORT", "MAINLY_DRIVING", "BOTH"]),
  priority_1: priorityValueSchema,
  priority_2: optionalPrioritySchema,
  priority_3: optionalPrioritySchema,
});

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

type ProfileForm = z.infer<typeof profileSchema>;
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

function displayTime(value: string) {
  const [hours, minutes] = value.split(":").map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return value;
  const suffix = hours >= 12 ? "PM" : "AM";
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

function isSchoolSuggestion(suggestion: GeocodeSuggestion) {
  return SCHOOL_NAME_PATTERN.test(`${suggestion.main_text} ${suggestion.description}`);
}

export default function SessionPage() {
  const params = useParams<{ sessionId: string }>();
  const searchParams = useSearchParams();
  const sessionId = params.sessionId;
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

  const [locLabel, setLocLabel] = useState("Work");
  const [locQuery, setLocQuery] = useState("");
  const [locSuggestions, setLocSuggestions] = useState<PlaceOption[]>([]);
  const [selectedPlace, setSelectedPlace] = useState<GeocodeSuggestion | null>(null);
  const [locSearchError, setLocSearchError] = useState<string | null>(null);
  const [locSearchPending, setLocSearchPending] = useState(false);
  const [locSearchAttempt, setLocSearchAttempt] = useState(0);
  const locSearchAbortRef = useRef<AbortController | null>(null);
  const [locDay, setLocDay] = useState<"WEEKDAY" | "WEEKEND">("WEEKDAY");
  const [locTime, setLocTime] = useState("08:00");
  const [locMode, setLocMode] = useState<"PUBLIC_TRANSPORT" | "DRIVING" | "BOTH">("PUBLIC_TRANSPORT");
  const [destinationOpen, setDestinationOpen] = useState(false);
  const [destinationRemovalPending, setDestinationRemovalPending] = useState(false);
  const [schoolsMatter, setSchoolsMatter] = useState(false);
  const [namedSchools, setNamedSchools] = useState<string[]>([]);
  const [schoolQuery, setSchoolQuery] = useState("");
  const [schoolSuggestions, setSchoolSuggestions] = useState<GeocodeSuggestion[]>([]);
  const [schoolSearchError, setSchoolSearchError] = useState<string | null>(null);
  const [schoolSearchPending, setSchoolSearchPending] = useState(false);
  const schoolSearchAbortRef = useRef<AbortController | null>(null);
  const [profileSaved, setProfileSaved] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);
  const [listingSavedMsg, setListingSavedMsg] = useState<string | null>(null);
  const [pasteWarnings, setPasteWarnings] = useState<string[]>([]);
  const [pasteFieldSources, setPasteFieldSources] = useState<Record<string, string>>({});
  const [pasteInitialCanonical, setPasteInitialCanonical] = useState<{ flat_type?: string; flat_model?: string }>({});
  const [floorAreaUnit, setFloorAreaUnit] = useState<FloorAreaUnit>("sqm");
  const [pendingRemoval, setPendingRemoval] = useState<SessionListing | null>(null);
  const shortlistHeadingRef = useRef<HTMLHeadingElement>(null);
  const addFlatHeadingRef = useRef<HTMLHeadingElement>(null);

  const sessionQuery = useQuery({
    queryKey: ["session", sessionId],
    queryFn: () => getSession(sessionId),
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
  const otherLocations = (sessionQuery.data?.buyer_profile?.important_locations ?? []).slice(1);
  const hasSavedProfile = Boolean(profileSaved || sessionQuery.data?.profile_saved);

  const profileForm = useForm<ProfileForm>({
    resolver: zodResolver(profileSchema),
    mode: "onChange",
    defaultValues: {
      max_budget: 730000,
      main_transport_mode: "MAINLY_PUBLIC_TRANSPORT",
      // Nothing is picked until the buyer taps a priority.
      priority_1: "" as ProfileForm["priority_1"],
      priority_2: "",
      priority_3: "",
    },
  });

  const listingForm = useForm<ListingForm>({
    resolver: zodResolver(listingSchema),
    mode: "onChange",
    defaultValues: { flat_type: "4 ROOM", storey_range: "" },
  });

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("demo") === "1" || document.body.dataset.demoActive === "true") return;
    const profile = sessionQuery.data?.buyer_profile;
    if (!profile) return;

    setProfileSaved(true);
    setSchoolsMatter(profile.schools_matter);
    setNamedSchools(
      profile.named_schools?.length
        ? profile.named_schools
        : profile.named_school
          ? [profile.named_school]
        : [],
    );
    const savedLocation = profile.important_locations?.[0];
    if (savedLocation) {
      setLocLabel(savedLocation.label);
      setLocQuery(savedLocation.formatted_address ?? "");
      setLocDay(savedLocation.usual_day_type ?? "WEEKDAY");
      setLocMode((savedLocation.transport_mode as typeof locMode | null) ?? "PUBLIC_TRANSPORT");
      setLocTime(savedLocation.departure_time_local?.slice(0, 5) || "08:00");
      if (
        savedLocation.place_id &&
        savedLocation.formatted_address &&
        savedLocation.latitude != null &&
        savedLocation.longitude != null
      ) {
        setSelectedPlace({
          place_id: savedLocation.place_id,
          description: savedLocation.formatted_address,
          main_text: savedLocation.label,
          formatted_address: savedLocation.formatted_address,
          latitude: savedLocation.latitude,
          longitude: savedLocation.longitude,
        });
      }
      setDestinationOpen(false);
    }

    const savedPriorities = profile.priorities ?? [];
    const validPriorities = savedPriorities.filter(
      (value): value is (typeof PRIORITY_VALUES)[number] =>
        PRIORITY_VALUES.includes(value as (typeof PRIORITY_VALUES)[number]),
    );
    profileForm.reset({
      max_budget: profile.max_budget,
      main_transport_mode: profile.main_transport_mode as ProfileForm["main_transport_mode"],
      priority_1: validPriorities[0] ?? "AFFORDABILITY",
      priority_2: validPriorities[1] ?? "",
      priority_3: validPriorities[2] ?? "",
    });
  }, [profileForm, sessionQuery.data]);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("demo") !== "1" && document.body.dataset.demoActive !== "true") return;
    try {
      const saved = JSON.parse(localStorage.getItem("nearhome_interactive_demo_form") ?? "{}") as Record<string, unknown>;
      const mode = String(saved.main_transport_mode ?? "MAINLY_PUBLIC_TRANSPORT") as ProfileForm["main_transport_mode"];
      const priorities = Array.isArray(saved.priorities) ? saved.priorities.map(String) : [];
      profileForm.reset({
        max_budget: Number(saved.max_budget ?? 730000),
        main_transport_mode: mode,
        priority_1: (priorities[0] ?? "") as ProfileForm["priority_1"],
        priority_2: (priorities[1] ?? "") as ProfileForm["priority_2"],
        priority_3: (priorities[2] ?? "") as ProfileForm["priority_3"],
      });
      setProfileSaved(false);
      setSchoolsMatter(Boolean(saved.schools_matter));
      setNamedSchools(Array.isArray(saved.named_schools) ? saved.named_schools.map(String) : []);
      setLocLabel("Work");
      setLocQuery("");
      setSelectedPlace(null);
      setDestinationOpen(false);
      const place = saved.important_location as Record<string, unknown> | undefined;
      if (place) {
        setLocLabel(String(place.label ?? "Work"));
        setLocQuery(String(place.formatted_address ?? ""));
        setSelectedPlace({
          place_id: String(place.place_id ?? "demo-place"),
          description: String(place.description ?? place.formatted_address ?? "Raffles Place, Singapore"),
          main_text: String(place.main_text ?? "Raffles Place"),
          formatted_address: String(place.formatted_address ?? "Raffles Place, Singapore"),
          latitude: Number(place.latitude ?? 1.284),
          longitude: Number(place.longitude ?? 103.852),
        });
      }
    } catch {
      // Ignore an incomplete local demo snapshot and use the form defaults.
    }
  }, [profileForm]);

  const selectedPriorities = profileForm.watch(["priority_1", "priority_2", "priority_3"]);

  const orderedPriorities = selectedPriorities.filter(
    (value): value is (typeof PRIORITY_VALUES)[number] => Boolean(value),
  );
  const pastedOnlyLink = isOnlyLink(pasteText);

  function setOrderedPriorities(priorities: Array<(typeof PRIORITY_VALUES)[number]>) {
    profileForm.setValue("priority_1", (priorities[0] ?? "") as ProfileForm["priority_1"], { shouldValidate: true });
    profileForm.setValue("priority_2", priorities[1] ?? "", { shouldValidate: true });
    profileForm.setValue("priority_3", priorities[2] ?? "", { shouldValidate: true });
  }

  const saveProfile = useMutation({
    mutationFn: (values: ProfileForm) => {
      if (locQuery.trim() && !selectedPlace) {
        throw new Error("Choose a confirmed location from the address results before saving the profile.");
      }
      if (schoolQuery.trim()) {
        throw new Error("Choose each named school from the Singapore address results before saving the profile.");
      }
      const important_locations = selectedPlace
        ? [
            {
              label: locLabel,
              place_id: selectedPlace.place_id,
              formatted_address: selectedPlace.formatted_address,
              latitude: selectedPlace.latitude,
              longitude: selectedPlace.longitude,
              usual_day_type: locDay,
              departure_time_local: locTime + ":00",
              transport_mode: locMode,
            },
          ]
        : [];
      // This form edits the first saved place. Trips added on the comparison page are saved again as they are.
      const other_locations = otherLocations.map(({ label, place_id, formatted_address, latitude, longitude, usual_day_type, departure_time_local, transport_mode }) => ({ label, place_id, formatted_address, latitude, longitude, usual_day_type, departure_time_local, transport_mode }));
      return saveBuyerProfile(sessionId, {
        max_budget: values.max_budget,
        main_transport_mode: values.main_transport_mode,
        priorities: [values.priority_1, values.priority_2, values.priority_3]
          .filter(Boolean)
          .map((priority_type) => ({ priority_type })),
        important_locations: [...important_locations, ...other_locations],
        schools_matter: schoolsMatter,
        named_schools: namedSchools,
      });
    },
    onSuccess: () => {
      setProfileSaved(true);
      setEditingProfile(false);
      qc.invalidateQueries({ queryKey: ["session", sessionId] });
      qc.invalidateQueries({ queryKey: ["comparison", sessionId] });
      window.requestAnimationFrame(() => {
        addFlatHeadingRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        addFlatHeadingRef.current?.focus();
      });
    },
  });

  const addListing = useMutation({
    mutationFn: (values: ListingForm) =>
      addManualListing(sessionId, {
        ...values,
        // The API and all downstream models use square metres as the canonical unit.
        floor_area_sqm: canonicalFloorAreaSqm(values.floor_area_sqm, floorAreaUnit),
      }),
    onSuccess: async () => {
      listingForm.reset({ flat_type: "4 ROOM", storey_range: "" });
      setFloorAreaUnit("sqm");
      setListingSavedMsg("Listing saved.");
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
    onSuccess: async () => {
      resetSmartPaste();
      setListingSavedMsg("Listing saved.");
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

  function handleLocationQueryChange(q: string) {
    setLocQuery(q);
    setSelectedPlace(null);
    setLocSearchError(null);
  }

  async function selectPlace(option: PlaceOption) {
    // Typing again, or picking another result, cancels this pick.
    locSearchAbortRef.current?.abort();
    const pick = new AbortController();
    locSearchAbortRef.current = pick;
    setLocSearchError(null);
    try {
      setLocSearchPending(true);
      const place = await resolvePlace(option);
      if (pick.signal.aborted) return;
      setSelectedPlace(place);
      setLocSuggestions([]);
      setLocQuery(place.formatted_address);
    } catch {
      if (pick.signal.aborted) return;
      // Google could not locate it, so offer OneMap's matches for the same name.
      const fallback = await geocodeAddress(option.main_text, pick.signal).catch(() => ({ suggestions: [] }));
      if (pick.signal.aborted) return;
      setLocSuggestions(fallback.suggestions);
      setLocSearchError(
        fallback.suggestions.length > 0
          ? "We couldn't load that place. Pick the closest match below."
          : "We couldn't load that place. Try another search.",
      );
    } finally {
      if (!pick.signal.aborted) setLocSearchPending(false);
    }
  }

  function clearDestination() {
    locSearchAbortRef.current?.abort();
    setLocLabel("Work");
    setLocQuery("");
    setLocSuggestions([]);
    setSelectedPlace(null);
    setLocSearchError(null);
    setLocSearchPending(false);
    setLocDay("WEEKDAY");
    setLocTime("08:00");
    setLocMode("PUBLIC_TRANSPORT");
    setDestinationOpen(false);
    setProfileSaved(false);
  }

  useEffect(() => {
    const query = locQuery.trim();
    locSearchAbortRef.current?.abort();
    locSearchAbortRef.current = null;

    if (query.length < 3) {
      setLocSuggestions([]);
      setLocSearchPending(false);
      return;
    }

    if (selectedPlace?.formatted_address === query) {
      setLocSuggestions([]);
      setLocSearchPending(false);
      return;
    }

    const controller = new AbortController();
    locSearchAbortRef.current = controller;
    const timeout = window.setTimeout(() => {
      setLocSearchPending(true);
      searchPlaces(query, controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return;
          setLocSuggestions(result.suggestions);
          setLocSearchError(
            result.suggestions.length > 0
              ? null
              : "No matching Singapore location found. Check the address and try again.",
          );
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setLocSuggestions([]);
          setLocSearchError(error instanceof Error ? error.message : "Address search failed. Please retry.");
        })
        .finally(() => {
          if (!controller.signal.aborted) setLocSearchPending(false);
        });
    }, 350);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
      if (locSearchAbortRef.current === controller) locSearchAbortRef.current = null;
    };
  }, [locQuery, locSearchAttempt, selectedPlace]);

  function retryLocationSearch() {
    setLocSearchError(null);
    setLocSearchAttempt((attempt) => attempt + 1);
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

  const workflowStep: "profile" | "listings" | "compare" = !hasSavedProfile
    ? "profile"
    : listingCount < 2
      ? "listings"
      : "compare";

  // In the walkthrough, keep the demo parameters on this link so any navigation
  // through it stays on demo fixtures rather than the real API.
  const comparisonRunHref = searchParams.get("demo") === "1"
    ? `/session/${sessionId}/comparison?${new URLSearchParams({ ...Object.fromEntries(searchParams), run: "1" })}`
    : `/session/${sessionId}/comparison?run=1`;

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
    <div className="nh-workflow-grid flex flex-col gap-7 py-8 sm:py-10">
      <div className="order-0 space-y-4">
        {workflowStep === "profile" || editingProfile ? (
          <Link href="/" className="nh-back">← Back</Link>
        ) : (
          <button type="button" className="nh-back" onClick={() => { setEditingProfile(true); window.requestAnimationFrame(() => document.getElementById("buyer-profile")?.scrollIntoView({ behavior: "smooth", block: "start" })); }}>← Back to your priorities</button>
        )}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="nh-section-kicker">Step {workflowStep === "profile" ? "1" : workflowStep === "listings" ? "2" : "3"} of 3</p>
            <h2 className="mt-1 text-3xl font-bold tracking-tight text-blue-950">{workflowStep === "profile" ? "What matters most to you?" : workflowStep === "listings" ? "Add the flats you're looking at" : "Your flats are ready to compare"}</h2>
            <p className="mt-1 max-w-2xl text-slate-600">{workflowStep === "profile" ? "About a minute. You can change all of this later." : workflowStep === "listings" ? "Paste 2 to 5 listings. You'll check each one before it's added." : listingCount < 5 ? `Compare them now, or add up to ${5 - listingCount} more.` : "Compare them now. Five is the most you can add."}</p>
          </div>
        </div>
        <WorkflowStepper current={workflowStep} profileSaved={Boolean(profileSaved || sessionQuery.data?.profile_saved)} listingCount={listingCount} sessionId={sessionId} />
      </div>

      {hasSavedProfile && !editingProfile ? null : (
      <section id="buyer-profile" className="nh-card order-1 border-blue-100">
        {hasSavedProfile && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-lg font-semibold text-blue-950">Edit your priorities</h3>
            <button type="button" className="text-sm font-semibold text-teal-700 hover:underline" onClick={() => setEditingProfile(false)}>Cancel</button>
          </div>
        )}
        <form
          className={hasSavedProfile ? "mt-6 space-y-7" : "space-y-7"}
          onSubmit={profileForm.handleSubmit((v) => {
            setProfileSaved(false);
            saveProfile.mutate(v);
          })}
        >
          <section aria-labelledby="decision-priorities-heading">
            <h4 id="decision-priorities-heading" className="text-base font-semibold text-slate-900">Pick up to three, most important first</h4>
            <p className="mt-1 text-sm text-slate-600">Your first pick counts most ({Math.round(PRIORITY_WEIGHTS_BY_RANK[0] * 100)}%, then {Math.round(PRIORITY_WEIGHTS_BY_RANK[1] * 100)}% and {Math.round(PRIORITY_WEIGHTS_BY_RANK[2] * 100)}%).</p>
            <div className="mt-3" data-demo-id="priority-ranking">
              <PriorityChips
                priorities={orderedPriorities}
                options={PRIORITY_VALUES.map((value) => ({
                  value,
                  label: PRIORITY_LABELS[value],
                  description: PRIORITY_DESCRIPTIONS[value],
                  demoId: PRIORITY_DEMO_IDS[value],
                }))}
                onChange={(next) => setOrderedPriorities(next as PriorityValue[])}
              />
              {orderedPriorities.includes("FUTURE_VALUE") && orderedPriorities.includes("LEASE") && (
                <p className="mt-2 text-sm text-slate-600">{FUTURE_VALUE_NAME} already includes the lease, so picking both counts it twice.</p>
              )}
            </div>
          </section>
          <section aria-labelledby="budget-heading">
            <h4 id="budget-heading" className="text-base font-semibold text-slate-900">The most you&apos;d pay</h4>
            <p className="mt-1 text-sm text-slate-600">We&apos;ll show how far each flat is over or under.</p>
            <label className="mt-3 flex max-w-xs items-center gap-2">
              <span className="text-lg font-semibold text-slate-700" aria-hidden="true">$</span>
              <input type="number" inputMode="numeric" aria-label="The most you'd pay, in Singapore dollars" className="nh-input mt-0" data-demo-id="budget" {...profileForm.register("max_budget")} />
            </label>
          </section>
          <section aria-labelledby="transport-mode-heading">
            <h4 id="transport-mode-heading" className="text-base font-semibold text-slate-900">How do you usually get around?</h4>
            <div className="mt-3">
              <SegmentedControl
                label="How do you usually get around?"
                value={profileForm.watch("main_transport_mode")}
                options={[
                  { value: "MAINLY_PUBLIC_TRANSPORT", label: "Mostly public transport" },
                  { value: "MAINLY_DRIVING", label: "Mostly driving" },
                  { value: "BOTH", label: "Both" },
                ]}
                demoId="transport-both"
                demoOptionValue="BOTH"
                onChange={(value) => profileForm.setValue("main_transport_mode", value, { shouldValidate: true })}
              />
            </div>
            <p className="mt-2 text-sm text-slate-600">This only changes what we put first. You&apos;ll still see public transport, and driving.</p>
          </section>
          <section className="nh-optional-section" aria-labelledby="regular-destination-heading">
            <div className="flex flex-wrap items-center gap-2">
              <h4 id="regular-destination-heading" className="text-base font-semibold text-slate-900">Somewhere you go often</h4>
              <span className="text-sm text-slate-500">· optional</span>
            </div>
            <p className="mt-1 text-sm text-slate-600">Work, school or family. We&apos;ll time the trip from each flat.</p>
            {otherLocations.length > 0 && <p className="mt-1 text-sm text-slate-600">Your other trips ({otherLocations.map((location) => location.label).join(", ")}) are kept. Change them on the comparison page.</p>}
            {!destinationOpen && !selectedPlace && (
              <button type="button" data-demo-id="destination-add" className="mt-4 nh-secondary" onClick={() => setDestinationOpen(true)} aria-expanded="false">+ Add a place</button>
            )}
            {!destinationOpen && selectedPlace && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div>
                  <p className="font-medium text-slate-900">{locLabel || "Regular destination"}</p>
                  <p className="mt-1 text-sm text-slate-700">{selectedPlace.formatted_address}</p>
                  <p className="mt-1 text-xs text-slate-500">{locDay === "WEEKDAY" ? "Weekdays" : "Weekends"} at {displayTime(locTime)} · {locMode === "PUBLIC_TRANSPORT" ? "Public transport" : locMode === "DRIVING" ? "Driving" : "Both modes"}</p>
                </div>
                <div className="flex gap-2">
                  <button type="button" className="nh-secondary" onClick={() => setDestinationOpen(true)}>Edit</button>
                  <button type="button" className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:border-red-300 hover:text-red-700" onClick={() => setDestinationRemovalPending(true)}>Remove</button>
                </div>
              </div>
            )}
            {destinationOpen && (
              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="grid gap-4 md:grid-cols-2">
                  <label className="nh-label">Label <input className="nh-input" placeholder="e.g. Work" value={locLabel} onChange={(e) => setLocLabel(e.target.value)} /></label>
                  <label className="nh-label md:col-span-2">Search Singapore address <input data-demo-id="destination-query" className="nh-input" placeholder="Search address…" value={locQuery} onChange={(e) => handleLocationQueryChange(e.target.value)} aria-describedby={locSearchError ? "location-search-error" : undefined} /></label>
                  {locSearchPending && <p className="text-xs text-slate-500 md:col-span-2">Searching Singapore addresses…</p>}
                  {locSuggestions.length > 0 && <ul className="rounded-lg border border-slate-200 bg-white text-sm md:col-span-2">{locSuggestions.map((s) => <li key={s.place_id}><button type="button" data-demo-id="destination-suggestion" className="w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => void selectPlace(s)}>{s.description}</button></li>)}{locSuggestions.some(isGoogleOption) && <li className="px-3 py-2 text-right text-xs text-[#5E5E5E]"><span translate="no">Google Maps</span></li>}</ul>}
                  {locSearchError && <div className="flex items-center gap-2 text-xs text-red-700 md:col-span-2" role="alert" id="location-search-error"><span>{locSearchError}</span><button type="button" className="font-medium underline" onClick={retryLocationSearch} disabled={locSearchPending}>Retry</button></div>}
                  <label className="nh-label">Typical day <select className="nh-select" value={locDay} onChange={(e) => setLocDay(e.target.value as "WEEKDAY" | "WEEKEND")}><option value="WEEKDAY">Weekday</option><option value="WEEKEND">Weekend</option></select></label>
                  <label className="nh-label">Leave home at <input type="time" className="nh-input" value={locTime} onChange={(e) => setLocTime(e.target.value)} /></label>
                  <div className="md:col-span-2"><p className="text-sm font-medium text-slate-800">Preferred travel mode</p><div className="mt-2"><SegmentedControl label="Preferred destination travel mode" value={locMode} options={[{ value: "PUBLIC_TRANSPORT", label: "Public transport" }, { value: "DRIVING", label: "Driving" }, { value: "BOTH", label: "Both" }]} onChange={setLocMode} /></div></div>
                </div>
                {selectedPlace && <p className="mt-3 text-xs text-green-700">Confirmed: {selectedPlace.formatted_address}</p>}
                <p className="mt-3 text-xs text-slate-500">Area-level driving connectivity is assessed separately, even without a destination.</p>
                <div className="mt-4 flex flex-wrap justify-end gap-2">
                  {selectedPlace && <button type="button" className="mr-auto text-sm text-red-700 underline" onClick={() => setDestinationRemovalPending(true)}>Remove destination</button>}
                  <button type="button" className="nh-secondary" onClick={() => selectedPlace ? setDestinationOpen(false) : clearDestination()}>Cancel</button>
                  <button type="button" data-demo-id="destination-done" className="nh-primary" disabled={!selectedPlace} onClick={() => setDestinationOpen(false)}>Done</button>
                </div>
              </div>
            )}
          </section>
          <section className="rounded-xl border border-slate-200 bg-slate-50/70 p-4" aria-labelledby="schools-preference-heading">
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
          <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 pt-6">
            <button
              type="submit"
              data-demo-id="save-profile"
              className="nh-primary"
              disabled={saveProfile.isPending || !profileForm.formState.isValid}
            >
              {saveProfile.isPending ? "Saving…" : hasSavedProfile ? "Save changes" : "Next: add your flats →"}
            </button>
            {!profileForm.formState.isValid && <p className="text-sm font-medium text-red-700" role="status">Add your budget and at least one priority to carry on.</p>}
            {saveProfile.isError && (
              <p className="text-sm text-red-600" role="alert">{String(saveProfile.error.message)}</p>
            )}
          </div>
        </form>
      </section>
      )}

      {hasSavedProfile && (
        <section className="nh-card order-2 border-blue-100" aria-labelledby="saved-listings-heading">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 ref={shortlistHeadingRef} tabIndex={-1} id="saved-listings-heading" className="text-lg font-semibold text-blue-950">
              Your shortlist · {savedListings.length} of 5
            </h3>
            <p className="text-sm text-slate-600">
              {savedListings.length >= 2
                ? savedListings.length < 5 ? `Ready to compare. You can add up to ${5 - savedListings.length} more.` : "Ready to compare."
                : `${savedListings.length} of 2 flats needed`}
            </p>
          </div>
          {savedListings.length === 0 && <p className="mt-3 text-sm text-slate-600">No flats yet. Paste your first listing below.</p>}
          {listingSavedMsg && (
            <p className="mt-2 text-sm text-green-700" role="status">{listingSavedMsg}</p>
          )}
          {savedListings.length > 0 && <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {savedListings.map((l) => (
              <li key={l.listing_id} className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 text-sm">
                <div>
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
          {listingCount >= 2 && (
            <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-slate-200 pt-4">
              <Link href={comparisonRunHref} data-demo-id="run-comparison" className="nh-primary">
                Compare {listingCount} flats →
              </Link>
              <p className="text-sm text-slate-600">It takes a minute or two to check transport, driving and schools.</p>
            </div>
          )}
        </section>
      )}

      {hasSavedProfile && listingCount < 5 && (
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

      <ConfirmDialog
        open={pendingRemoval !== null}
        title="Remove this flat?"
        message={pendingRemoval ? `Remove ${pendingRemoval.address} from your shortlist? Any confirmed details, enrichment results and notes saved for this flat will also be removed from this comparison.` : ""}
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
      <ConfirmDialog
        open={destinationRemovalPending}
        title="Remove regular destination?"
        message="Remove this destination from the profile form? Select Update profile afterwards to save the change."
        confirmLabel="Remove destination"
        onCancel={() => setDestinationRemovalPending(false)}
        onConfirm={() => {
          clearDestination();
          setDestinationRemovalPending(false);
        }}
      />
      <PasteHelpDialog
        open={pasteHelpOpen}
        onClose={() => setPasteHelpOpen(false)}
        returnFocusRef={pasteHelpButtonRef}
      />
    </div>
  );
}
