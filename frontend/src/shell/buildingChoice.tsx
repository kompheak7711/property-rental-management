// DL-250 (More buildings step 3, mock-up board 2): ONE Building switch at the top of the side
// menu. It shows only with two or more buildings; the lists (Units, Leases, Invoices, Utilities,
// Move-outs) follow the chosen building. The choice is kept on the device. With one building
// nothing is read and every list stays as it was.
// T111 (UX-45): the last good list of buildings is kept too, so a slow or failed read of it never
// turns the lists of one building into lists of all buildings.

import {
  type ReactNode,
  type RefObject,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  type Building,
  type BuildingApi,
  activeBuildings,
  buildingName,
} from "../buildingClient";
import { type Language, englishOnly } from "../signInText";
import type { UnitApi } from "../unitClient";
import { Icon } from "./icons";

/** The device key of the chosen building (the same style as the menu keys). */
export const BUILDING_KEY = "prm.building";
/** The device key of the last good list: its Property, and the id and names of each building. */
const LIST_KEY = "prm.buildings";

export interface BuildingChoice {
  /** The buildings not removed, none with one building. Until a read works, those kept on the
   * device: the last good list, or only the chosen building when just its id is kept. */
  buildings: Building[];
  /** The chosen building, or null for All buildings (and always null with one building). */
  chosen: Building | null;
  choose: (buildingId: string | null) => void;
  /** True when a record of this Unit shows under the chosen building. */
  showsUnit: (unitId: string | null | undefined) => boolean;
  /** The building of a Unit, when two or more buildings exist and it is known. */
  buildingOfUnit: (unitId: string | null | undefined) => Building | null;
  /** The same by Unit number (the papers know the number), DL-250 step 5. */
  buildingOfUnitNumber: (
    unitNumber: string | null | undefined,
  ) => Building | null;
  /** How the Units were read. Until "read" the building of a Unit is not known, and showsUnit
   * hides nothing. Always "read" with one building, where nothing is read. */
  unitsRead: "loading" | "failed" | "read";
  /** The list of buildings: "loading" only when it is read again after a failed read. */
  listRead: "loading" | "failed" | "read";
  /** If a paper can name the building of this Unit number: the list and the Units were read in this
   * visit. A building that is not in the old list counts as the last read of the list did. */
  papersRead: (unitNumber: string) => "loading" | "failed" | "read";
  /** Reads again what failed, the buildings or the Units, for Retry. */
  readAgain: () => void;
}

/** A list of buildings, how it was read, and Retry. */
export type BuildingsRead = Pick<
  BuildingChoice,
  "buildings" | "listRead" | "readAgain"
>;

const ALL: BuildingChoice = {
  buildings: [],
  chosen: null,
  choose: () => undefined,
  showsUnit: () => true,
  buildingOfUnit: () => null,
  buildingOfUnitNumber: () => null,
  unitsRead: "read",
  listRead: "read",
  papersRead: () => "read",
  readAgain: () => undefined,
};

const Context = createContext<BuildingChoice>(ALL);

/** The building choice; outside a provider every record shows (one building). */
export function useBuildingChoice(): BuildingChoice {
  return useContext(Context);
}

function readSaved(): string | null {
  try {
    return window.localStorage.getItem(BUILDING_KEY);
  } catch {
    return null;
  }
}

function save(buildingId: string | null) {
  try {
    if (buildingId === null) window.localStorage.removeItem(BUILDING_KEY);
    else window.localStorage.setItem(BUILDING_KEY, buildingId);
  } catch {
    // The device keeps nothing; the choice lasts until the page is reloaded.
  }
}

/** The buildings that the device keeps for this Property; never those of another one. */
function readKept(propertyId: string): Building[] {
  if (propertyId === "") return [];
  const known = (item: Partial<Building>): Building => ({
    building_id: "",
    property_id: propertyId,
    name_en: TEXT.nameless[0],
    name_km: null,
    address_text: null,
    description: null,
    takes_short_stays: false,
    sort_order: 0,
    removed: false,
    unit_count: 0,
    version: 0,
    ...item,
  });
  try {
    const kept = JSON.parse(
      window.localStorage.getItem(LIST_KEY) ?? "null",
    ) as { propertyId: string; items: Partial<Building>[] } | null;
    if (kept !== null)
      return kept.propertyId === propertyId ? kept.items.map(known) : [];
  } catch {
    // Not readable, as with no list.
  }
  const chosen = readSaved();
  return chosen === null ? [] : [known({ building_id: chosen })];
}

function keep(propertyId: string, found: Building[]) {
  const items = found.map(({ building_id, name_en, name_km }) => ({
    building_id,
    name_en,
    name_km,
  }));
  try {
    if (items.length === 0) window.localStorage.removeItem(LIST_KEY);
    else
      window.localStorage.setItem(
        LIST_KEY,
        JSON.stringify({ propertyId, items }),
      );
  } catch {
    // The device keeps nothing; the list lasts until the page is reloaded.
  }
}

export function BuildingChoiceProvider({
  propertyId,
  buildingApi,
  unitApi,
  refreshKey,
  children,
}: {
  /** Empty: nothing is read, no building is named and every record shows. */
  propertyId: string;
  buildingApi: Pick<BuildingApi, "list">;
  unitApi: Pick<UnitApi, "list">;
  /** The buildings are read again when this changes (the open page). */
  refreshKey: string;
  children: ReactNode;
}) {
  const [buildings, setBuildings] = useState(() => readKept(propertyId));
  // The list was read in this visit. The papers name no building before: no address is kept.
  const [fresh, setFresh] = useState(false);
  const [listRead, setListRead] = useState<BuildingChoice["listRead"]>("read");
  const [unitBuilding, setUnitBuilding] = useState<ReadonlyMap<
    string,
    string
  > | null>(null);
  const [numberBuilding, setNumberBuilding] = useState<ReadonlyMap<
    string,
    string
  > | null>(null);
  const [chosenId, setChosenId] = useState<string | null>(readSaved);
  const [unitsRead, setUnitsRead] =
    useState<BuildingChoice["unitsRead"]>("loading");
  const sequence = useRef(0);

  // The buildings and the Units of another Property say nothing about this one.
  const [shownProperty, setShownProperty] = useState(propertyId);
  if (shownProperty !== propertyId) {
    setShownProperty(propertyId);
    setBuildings(readKept(propertyId));
    setFresh(false);
    setListRead("read");
    setUnitsRead("loading");
  }

  const readUnits = useCallback(
    async (operation: number) => {
      try {
        const map = new Map<string, string>();
        const byNumber = new Map<string, string>();
        let cursor: string | undefined;
        for (let page = 0; page < 100; page++) {
          const read = await unitApi.list(
            propertyId,
            cursor === undefined ? {} : { cursor },
          );
          for (const unit of read.items) {
            if (unit.building_id != null) {
              map.set(unit.unit_id, unit.building_id);
              if (unit.unit_number)
                byNumber.set(unit.unit_number, unit.building_id);
            }
          }
          if (read.next_cursor === null) break;
          cursor = read.next_cursor;
        }
        if (operation === sequence.current) {
          setUnitBuilding(map);
          setNumberBuilding(byNumber);
          setUnitsRead("read");
        }
      } catch {
        if (operation === sequence.current) {
          setUnitBuilding(null);
          setNumberBuilding(null);
          setUnitsRead("failed");
        }
      }
    },
    [propertyId, unitApi],
  );

  const readList = useCallback(
    async (operation: number, thenUnits: boolean) => {
      let found: Building[];
      try {
        found = activeBuildings((await buildingApi.list(propertyId)).items);
      } catch {
        // Not readable: the last good list and the choice stay.
        if (operation === sequence.current) setListRead("failed");
        return;
      }
      if (operation !== sequence.current) return;
      if (found.length < 2) found = [];
      setBuildings(found);
      setFresh(true);
      setListRead("read");
      keep(propertyId, found);
      const saved = readSaved();
      if (saved !== null && !found.some((item) => item.building_id === saved)) {
        setChosenId(null);
        save(null);
      }
      if (found.length === 0) {
        // Units that are still being read are not needed any more.
        sequence.current += 1;
        setUnitBuilding(null);
        setNumberBuilding(null);
        setUnitsRead("loading");
        return;
      }
      if (thenUnits) await readUnits(operation);
    },
    [buildingApi, propertyId, readUnits],
  );

  // With two or more buildings known, the Units do not wait for the list of buildings.
  const several = useRef(false);
  useEffect(() => {
    several.current = buildings.length > 0;
  });

  useEffect(() => {
    if (propertyId === "") return;
    const operation = ++sequence.current;
    // The Units read before stay in use while they are read again.
    setUnitsRead((before) => (before === "read" ? "read" : "loading"));
    setListRead((before) => (before === "read" ? "read" : "loading"));
    void readList(operation, !several.current);
    if (several.current) void readUnits(operation);
    return () => {
      // An answer for another Property, or after Sign out, is dropped.
      sequence.current += 1;
    };
  }, [propertyId, readList, readUnits, refreshKey]);

  // Only a read that ended is started again, so it goes with the reads that still run.
  const readAgain = useCallback(() => {
    if (listRead === "failed") {
      setListRead("loading");
      void readList(sequence.current, false);
    }
    if (unitsRead === "failed") {
      setUnitsRead("loading");
      void readUnits(sequence.current);
    }
  }, [listRead, readList, readUnits, unitsRead]);

  const choose = useCallback((buildingId: string | null) => {
    setChosenId(buildingId);
    save(buildingId);
  }, []);

  const value = useMemo<BuildingChoice>(() => {
    if (buildings.length === 0) return ALL;
    // A building removed, or one from another device, falls back to All buildings.
    const chosen =
      buildings.find((item) => item.building_id === chosenId) ?? null;
    const named = fresh ? buildings : [];
    const byId = new Map(named.map((item) => [item.building_id, item]));
    const buildingOfUnit = (unitId: string | null | undefined) => {
      if (unitId == null || unitBuilding === null) return null;
      const id = unitBuilding.get(unitId);
      return id === undefined ? null : (byId.get(id) ?? null);
    };
    const idOf = (unitNumber: string) =>
      numberBuilding?.get(unitNumber.replace(/^Unit\s+/, "").trim());
    const buildingOfUnitNumber = (unitNumber: string | null | undefined) => {
      const id = unitNumber == null ? undefined : idOf(unitNumber);
      return id === undefined ? null : (byId.get(id) ?? null);
    };
    return {
      buildings,
      chosen,
      choose,
      buildingOfUnit,
      buildingOfUnitNumber,
      showsUnit: (unitId) => {
        if (chosen === null) return true;
        // Until the Units are read, or for a record with no Unit, nothing is hidden.
        if (unitId == null || unitBuilding === null) return true;
        const id = unitBuilding.get(unitId);
        return id === undefined || id === chosen.building_id;
      },
      unitsRead,
      listRead,
      papersRead: (unitNumber) => {
        if (unitsRead === "failed" || (!fresh && listRead === "failed"))
          return "failed";
        if (!fresh || unitsRead !== "read") return "loading";
        // A parking space is never in the list of Units, so no read of the list brings its building.
        const id = idOf(unitNumber);
        return id === undefined || byId.has(id) ? "read" : listRead;
      },
      readAgain,
    };
  }, [
    buildings,
    chosenId,
    choose,
    fresh,
    listRead,
    numberBuilding,
    readAgain,
    unitBuilding,
    unitsRead,
  ]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

const TEXT = {
  label: ["Building", "អគារ"],
  all: ["All buildings", "អគារទាំងអស់"],
  whole: [
    "These figures are for all buildings. Reports show one building.",
    "តួលេខទាំងនេះសម្រាប់អគារទាំងអស់។ របាយការណ៍បង្ហាញអគារមួយ។",
  ],
  nameless: englishOnly("the chosen building"),
  retry: englishOnly("Retry"),
  list_failed: englishOnly(
    "The list of buildings could not be loaded. Press Retry.",
  ),
  list_loading: englishOnly("Loading the list of buildings…"),
  list_old: englishOnly(
    "The list of buildings could not be loaded, so this list may be old. Press Retry.",
  ),
  pick: englishOnly("Choose a building"),
  pick_req: englishOnly("Choose the building."),
  new_no_choice: englishOnly(
    "You cannot choose the building. This Unit will be saved in the first building. If that is wrong, ask a person with Settings access to move it before it is rented.",
  ),
  new_first: englishOnly("the first building"),
  new_not_known: englishOnly(
    "Unit {0} was saved, but it is not known in which building it is. Check the building on the Unit page.",
  ),
  leases: englishOnly(
    "The Units could not be loaded, so the app does not know which Leases belong to {0}. Press Retry, or choose All buildings in the menu.",
  ),
  moveouts: englishOnly(
    "The Units could not be loaded, so the app does not know which move-outs belong to {0}. Press Retry, or choose All buildings in the menu.",
  ),
} as const;

/** The switch at the top of the side menu; nothing with one building. Under it a notice with
 * Retry when the list of buildings could not be read. */
export function BuildingSwitch({ language }: { language: Language }) {
  const list = useBuildingChoice();
  const box = useRef<HTMLSelectElement>(null);
  return (
    <WithNotice box={box} failed="list_failed" language={language} list={list}>
      <SwitchBox box={box} language={language} />
    </WithNotice>
  );
}

function WithNotice({
  language,
  list: { listRead, readAgain },
  box,
  failed,
  children,
}: {
  language: Language;
  list: BuildingsRead;
  box: RefObject<HTMLSelectElement | null>;
  failed: "list_failed" | "list_old";
  children: ReactNode;
}) {
  const retried = useRef(false);
  // The notice goes away with its Retry: the focus that was on it goes to the box.
  useEffect(() => {
    if (listRead === "loading") return;
    const lost = retried.current && document.activeElement === document.body;
    retried.current = false;
    if (listRead === "read" && lost) box.current?.focus();
  }, [box, listRead]);
  const key = listRead === "failed" ? failed : "list_loading";
  return (
    <>
      {children}
      {listRead !== "read" && (
        <RetryNotice
          language={language}
          onRetry={() => {
            retried.current = true;
            readAgain();
          }}
          text={TEXT[key][language === "km" ? 1 : 0]}
        />
      )}
    </>
  );
}

/** T110 (UX-45): the Building box of New Unit and New space, with a notice and Retry under it; no
 * box when `list` has no buildings. It starts on `start` and never moves to another building by
 * itself: with none, or one that was removed, it says "Choose a building" (`missing`). `required`
 * is the mark in its label. */
export function useBuildingBox(
  language: Language,
  id: string,
  list: BuildingsRead,
  start: string | null,
  required?: string,
) {
  const box = useRef<HTMLSelectElement>(null);
  const [picked, setPicked] = useState<string | null>(null);
  if (picked === null && start !== null) setPicked(start);
  const [asked, setAsked] = useState(false);
  const known = list.buildings.some((item) => item.building_id === picked);
  const building = known ? picked : null;
  const missing = list.buildings.length > 0 && building === null;
  const word = (key: keyof typeof TEXT) => TEXT[key][language === "km" ? 1 : 0];
  const field = list.buildings.length > 0 && (
    <WithNotice box={box} failed="list_old" language={language} list={list}>
      <div className="ui-field">
        <label htmlFor={id}>
          {word("label")}
          {required !== undefined && <span className="req">{required}</span>}
        </label>
        <select
          aria-invalid={asked && missing}
          id={id}
          onChange={(event) => {
            setPicked(event.currentTarget.value);
          }}
          ref={box}
          value={building ?? ""}
        >
          {missing && <option value="">{word("pick")}</option>}
          {list.buildings.map((item) => (
            <option key={item.building_id} value={item.building_id}>
              {buildingName(language, item)}
            </option>
          ))}
        </select>
        {asked && missing && (
          <p className="ui-error" role="alert">
            <Icon name="alert" small />
            <span>{word("pick_req")}</span>
          </p>
        )}
      </div>
    </WithNotice>
  );
  return { building, missing, field, setAsked };
}

/** What New Unit says about the building of the new Unit (T110). */
export function newUnitWords(
  language: Language,
  key: "new_no_choice" | "new_first" | "new_not_known",
  unitNumber = "",
): string {
  return TEXT[key][language === "km" ? 1 : 0].replace("{0}", () => unitNumber);
}

function RetryNotice({
  language,
  text,
  onRetry,
}: {
  language: Language;
  text: string;
  onRetry: () => void;
}) {
  return (
    <div className="ui-notice warn" role="status">
      <Icon name="alert" />
      <p>{text}</p>
      <button className="ui-btn" onClick={onRetry} type="button">
        {TEXT.retry[language === "km" ? 1 : 0]}
      </button>
    </div>
  );
}

/** T110 (UX-45): in place of a list while one building is chosen and the Units could not be
 * read, so the app does not know which records are of that building. */
export function UnitsFailed({
  language,
  list,
}: {
  language: Language;
  list: "leases" | "moveouts";
}) {
  const { chosen, readAgain } = useBuildingChoice();
  if (chosen === null) return null;
  // A function, so a "$" in a name is shown as typed.
  const text = TEXT[list][language === "km" ? 1 : 0].replace("{0}", () =>
    buildingName(language, chosen),
  );
  return <RetryNotice language={language} onRetry={readAgain} text={text} />;
}

function SwitchBox({
  language,
  box,
}: {
  language: Language;
  box: RefObject<HTMLSelectElement | null>;
}) {
  const { buildings, chosen, choose } = useBuildingChoice();
  if (buildings.length === 0) return null;
  const word = (key: keyof typeof TEXT) => TEXT[key][language === "km" ? 1 : 0];
  return (
    <label className="shell-building">
      <span className="ui-sr">{word("label")}</span>
      <select
        aria-label={word("label")}
        onChange={(event) => {
          const next = event.currentTarget.value;
          choose(next === "" ? null : next);
        }}
        ref={box}
        value={chosen?.building_id ?? ""}
      >
        <option value="">{word("all")}</option>
        {buildings.map((item) => (
          <option key={item.building_id} value={item.building_id}>
            {buildingName(language, item)}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The words of the Building column, shown on lists only when All buildings is chosen. */
export function buildingColumnName(language: Language): string {
  return TEXT.label[language === "km" ? 1 : 0];
}

/** DL-250 step 4: on Home and Payments, whose figures are for the whole business (the books are
 * not split by building), a note while one building is chosen in the side menu. */
export function AllBuildingsNote({ language }: { language: Language }) {
  const { chosen } = useBuildingChoice();
  if (chosen === null) return null;
  return (
    <div className="ui-notice info" role="note">
      <Icon name="info" />
      <p>{TEXT.whole[language === "km" ? 1 : 0]}</p>
    </div>
  );
}

/** DL-250 step 5: on a paper, under the business name, the name and address of the Unit's
 * building; nothing with one building. Khmer papers show the Khmer name when there is one. */
export function BuildingLines({ building }: { building: Building | null }) {
  if (building === null) return null;
  return (
    <>
      <span className="bld">{building.name_en}</span>
      {building.name_km !== null && building.name_km !== "" && (
        <span className="bld kh" lang="km">
          {building.name_km}
        </span>
      )}
      {building.address_text !== null && building.address_text !== "" && (
        <span className="bld">{building.address_text}</span>
      )}
    </>
  );
}
