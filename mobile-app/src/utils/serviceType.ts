export function getServiceTypeLabel(type: string | null | undefined): string {
  switch (type) {
    case 'service_contract':
      return 'Service Contract';
    case 'once_off':
      return 'Once-Off';
    case 'installation':
      return 'Installation';
    default:
      return type
        ? type.replace(/_/g, ' ').replace(/\b\w/g, character => character.toUpperCase())
        : 'Service';
  }
}
