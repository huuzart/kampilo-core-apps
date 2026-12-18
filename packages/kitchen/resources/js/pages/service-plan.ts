import type { Diet, MealGroup } from './shared';

export type ServicePerson = Diet & {
    key: string;
    name: string;
    mealChoice: MealGroup | 'undecided';
    changed: boolean;
    projectInstruction: string | null;
    conflicts: Record<string, string[]>;
};
export type Allocation = { ordinary: string; selected: Record<string, string> };
type Dish = {
    id: string;
    portions?: number | null;
    course: string | null;
    fixed: number | null;
    group: MealGroup | null;
};
type Data = {
    sheet: {
        total: number | null;
        groups: Record<MealGroup, number | null>;
        dishes: Dish[];
    };
    people: ServicePerson[] | null;
    confirmed?: boolean;
    stamp?: string;
    version?: number;
    expired?: boolean;
    stale?: boolean;
    ordinary?: string | null;
    assignments?: { key: string; dish: string }[];
};

export function mainDishes<T extends Dish>(dishes: T[]) {
    const mains = dishes.filter((dish) => dish.course === 'main');
    return mains.length ? mains : dishes.filter((dish) => dish.course === null);
}

export function matchesPerson(person: ServicePerson, type: string, search: string, substance = '') {
    if (!person.name.toLocaleLowerCase('nl').includes(search.trim().toLocaleLowerCase('nl'))) return false;
    // Both conditions must apply to the same need. A milk intolerance and
    // an unrelated allergy must never be shown as a milk allergy.
    if (substance && !person.needs.some((need) => need.substance === substance &&
        ((type !== 'allergy' && type !== 'intolerance') || need.type === type))) return false;
    return !type ||
        (type === 'wish' && person.wishes.length > 0) ||
        (type === 'combined' && person.wishes.length + person.needs.length > 1) ||
        person.wishes.some((wish) => 'wish/' + wish === type) ||
        person.needs.some((need) => type === need.type || type === 'need/' + need.substance);
}

// Only change explicitly selected, visible people. A single blocked choice
// cancels the entire operation. The server still validates the full meal.
export function shareDish(
    draft: Allocation, visible: ServicePerson[], mains: Dish[], keys: string[], dishId: string,
): Allocation | null {
    if (keys.length < 2 || new Set(keys).size !== keys.length || !mains.some((d) => d.id === dishId)) return null;
    const roster = new Map(visible.map((person) => [person.key, person]));
    const selected = { ...draft.selected };
    for (const key of keys) {
        const person = roster.get(key);
        if (!person || person.changed || person.conflicts[dishId]) return null;
        selected[key] = dishId;
    }
    return { ...draft, selected };
}

// Only use an unambiguous menu group as a starting point. Never infer
// suitability by eliminating recipes or matching individual ingredients.
export function propose(data: Data): Allocation {
    if (data.confirmed) {
        return {
            ordinary: data.ordinary ?? '',
            selected: Object.fromEntries((data.assignments ?? []).map(({ key, dish }) => [key, dish])),
        };
    }
    const mains = mainDishes(data.sheet.dishes);
    const single = (group: string) => {
        const candidates = mains.filter((dish) => dish.group === group && dish.fixed === null);
        if (candidates.length === 1) return candidates[0].id;
        if (mains.length === 1 && mains[0].group === null && mains[0].fixed === null) return mains[0].id;
        return '';
    };
    const people = data.people ?? [];
    const selected: Record<string, string> = {};
    for (const person of people) {
        const id = single(person.mealChoice);
        selected[person.key] = person.changed || person.conflicts[id] ? '' : id;
    }
    return { selected, ordinary: (data.sheet.total ?? 0) > people.length ? single('ordinary') : '' };
}

// Compute all portions from the full attendance, never from a filtered list.
export function distribution(data: Data, draft: Allocation) {
    const mains = mainDishes(data.sheet.dishes);
    const people = data.people ?? [];
    const rest = (data.sheet.total ?? 0) - people.length;
    const portions: Record<string, number> = Object.fromEntries(mains.map((dish) => [dish.id, 0]));
    let missing = 0;
    for (const person of people) {
        const id = draft.selected[person.key];
        if (!Object.hasOwn(portions, id) || person.conflicts[id]) missing++;
        else portions[id]++;
    }
    const needsOrdinary = rest > 0 && !mains.some((dish) =>
        dish.id === draft.ordinary && (dish.group === null || dish.group === 'ordinary'));
    if (rest > 0 && !needsOrdinary) portions[draft.ordinary] += rest;
    const countsInvalid = data.sheet.total === null || rest < 0 ||
        rest > (data.sheet.groups.ordinary ?? 0) || new Set(people.map((p) => p.key)).size !== people.length;
    const fixedMismatch = mains.some((dish) => dish.fixed !== null && portions[dish.id] !== dish.fixed);
    const ready = data.people !== null && mains.length > 0 && !missing && !needsOrdinary && !countsInvalid && !fixedMismatch;
    return { portions, rest, missing, needsOrdinary, countsInvalid, fixedMismatch, ready };
}

// Print the selected people from the fresh, authorised response only.
// Validate all servings before narrowing the list, including other eaters
// sharing the same dish. Never scale the recipe to a search result.
export function confirmedGroups(current: Data, fresh: Data, keys: string[]) {
    if (!current.confirmed || !current.people || !current.stamp || !current.version ||
        !fresh.confirmed || fresh.expired || fresh.stale || !fresh.people || !fresh.assignments ||
        current.stamp !== fresh.stamp || current.version !== fresh.version ||
        fresh.assignments.length !== fresh.people.length || fresh.people.some((p) => p.changed)) return null;
    const selected = new Set(keys);
    if (!selected.size || selected.size !== keys.length ||
        current.people.filter((p) => selected.has(p.key)).length !== keys.length) return null;
    const plan = propose(fresh);
    const check = distribution(fresh, plan);
    const mains = mainDishes(fresh.sheet.dishes);
    if (!check.ready || mains.some((dish) => check.portions[dish.id] !== dish.portions)) return null;
    const groups = new Map<string, ServicePerson[]>();
    for (const person of fresh.people) {
        if (!selected.delete(person.key)) continue;
        const id = plan.selected[person.key];
        const group = groups.get(id) ?? [];
        group.push(person);
        groups.set(id, group);
    }
    return selected.size === 0 ? groups : null;
}
