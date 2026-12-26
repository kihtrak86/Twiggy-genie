export const CANONICAL_ALLERGENS = [
    'peanut',
    'tree_nut',
    'dairy',
    'gluten',
    'soy',
    'egg',
    'shellfish',
    'sesame',
    'mustard',
    'fish',
];
const ALLERGEN_ALIASES = {
    peanut: 'peanut',
    peanuts: 'peanut',
    groundnut: 'peanut',
    groundnuts: 'peanut',
    tree_nut: 'tree_nut',
    tree_nuts: 'tree_nut',
    treenut: 'tree_nut',
    treenuts: 'tree_nut',
    'tree nut': 'tree_nut',
    'tree nuts': 'tree_nut',
    nut: 'tree_nut',
    nuts: 'tree_nut',
    cashew: 'tree_nut',
    cashews: 'tree_nut',
    almond: 'tree_nut',
    almonds: 'tree_nut',
    walnut: 'tree_nut',
    walnuts: 'tree_nut',
    pistachio: 'tree_nut',
    pistachios: 'tree_nut',
    hazelnut: 'tree_nut',
    hazelnuts: 'tree_nut',
    macadamia: 'tree_nut',
    pecan: 'tree_nut',
    pecans: 'tree_nut',
    dairy: 'dairy',
    milk: 'dairy',
    lactose: 'dairy',
    cheese: 'dairy',
    paneer: 'dairy',
    butter: 'dairy',
    ghee: 'dairy',
    cream: 'dairy',
    curd: 'dairy',
    dahi: 'dairy',
    yogurt: 'dairy',
    yoghurt: 'dairy',
    malai: 'dairy',
    khoya: 'dairy',
    gluten: 'gluten',
    wheat: 'gluten',
    maida: 'gluten',
    barley: 'gluten',
    rye: 'gluten',
    soy: 'soy',
    soya: 'soy',
    soybean: 'soy',
    soybeans: 'soy',
    tofu: 'soy',
    edamame: 'soy',
    egg: 'egg',
    eggs: 'egg',
    shellfish: 'shellfish',
    seafood: 'shellfish',
    prawn: 'shellfish',
    prawns: 'shellfish',
    shrimp: 'shellfish',
    shrimps: 'shellfish',
    crab: 'shellfish',
    crabs: 'shellfish',
    lobster: 'shellfish',
    lobsters: 'shellfish',
    sesame: 'sesame',
    til: 'sesame',
    mustard: 'mustard',
    fish: 'fish',
};
export function normalizeAllergen(raw) {
    const cleaned = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
    const spaced = raw.trim().toLowerCase();
    return ALLERGEN_ALIASES[cleaned] ?? ALLERGEN_ALIASES[spaced] ?? cleaned;
}
export function normalizeAllergens(rawList) {
    if (!rawList || !Array.isArray(rawList))
        return [];
    const unique = new Set();
    for (const item of rawList) {
        if (typeof item === 'string' && item.trim().length > 0) {
            unique.add(normalizeAllergen(item));
        }
    }
    return Array.from(unique);
}
/**
 * Strict dietary compatibility rules:
 * - jain: requires dish.veg_type === 'veg' AND dish.jain_friendly === true
 *         (never infer Jain suitability from veg label alone)
 * - veg: requires dish.veg_type === 'veg'
 * - eggetarian: allows 'veg' and 'egg'
 * - nonveg: allows 'veg', 'egg', and 'nonveg'
 */
export function isDishCompatibleWithDiet(dish, userDiet) {
    switch (userDiet) {
        case 'jain':
            return dish.veg_type === 'veg' && dish.jain_friendly === true;
        case 'veg':
            return dish.veg_type === 'veg';
        case 'eggetarian':
            return dish.veg_type === 'veg' || dish.veg_type === 'egg';
        case 'nonveg':
            return true;
        default:
            return false;
    }
}
/**
 * Conservative allergen safety check:
 * - If user has any allergens and dish allergen info is unknown, treat as UNSAFE.
 * - If any normalized dish allergen matches any normalized user allergen, treat as UNSAFE.
 */
export function findAllergenConflicts(dish, userAllergens) {
    const normalizedUser = normalizeAllergens(userAllergens);
    if (normalizedUser.length === 0) {
        return { safe: true, conflicts: [], unknownAllergens: !dish.allergens_known };
    }
    if (!dish.allergens_known) {
        return { safe: false, conflicts: [], unknownAllergens: true };
    }
    const normalizedDish = new Set(normalizeAllergens(dish.allergens));
    const conflicts = normalizedUser.filter((a) => normalizedDish.has(a));
    return {
        safe: conflicts.length === 0,
        conflicts,
        unknownAllergens: false,
    };
}
