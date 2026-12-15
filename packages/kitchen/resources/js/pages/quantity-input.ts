export function localizeQuantityInput(value: string) {
    return value.replaceAll('.', ',');
}

export function quantityForInput(value: string) {
    const [whole, fraction = ''] = value.split('.');
    const digits = fraction.replace(/0+$/, '');
    return digits ? `${whole},${digits}` : whole;
}
