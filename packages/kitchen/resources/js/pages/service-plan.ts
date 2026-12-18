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
    ordinary?: string | null;
    assignments?: { key: string; dish: string }[];
};

export function mainDishes<T extends Dish>(dishes: T[]) {
    const mains = dishes.filter((dish) => dish.course === 'main');
    return mains.length ? mains : dishes.filter((dish) => dish.course === null);
}

export function matchesPerson(person: ServicePerson, type: string, search: string) {
    if (!person.name.toLocaleLowerCase('nl').includes(search.trim().toLocaleLowerCase('nl'))) return false;
    return !type ||
        (type === 'wish' && person.wishes.length > 0) ||
        (type === 'combined' && person.wishes.length + person.needs.length > 1) ||
        person.wishes.some((wish) => 'wish/' + wish === type) ||
        person.needs.some((need) => type === need.type || type === 'need/' + need.substance);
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
