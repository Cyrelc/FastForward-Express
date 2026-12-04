import {MuiConfig} from '@react-awesome-query-builder/mui'
import {
    applyLeafLabel2,
    buildAddressSubfields,
    buildDeliveryTypeListValues,
    buildGroupListValues,
    matchedRulesField,
    relationFlagFields,
    sharedQueryBuilderSettings,
} from '../conditionalFieldShared'

export const timeActions = [
    {value: 'set', label: 'Set Base Time'},
    {value: 'add', label: 'Add Time'}
]

export const timeValueTypes = [
    {value: 'hours', label: 'Hours'},
    {value: 'field', label: 'Field'}
]

// Labels carry the Pickup/Delivery prefix like every other address field: the pickup and delivery copies
// otherwise both read "Zone Time > Time (Regular)", which is ambiguous in the field picker and in the
// rule text saved to human_readable (label2 shows the leaf label alone).
const buildZoneTimeSubfield = (prefix, deliveryTypes) => {
    const subfields = {}
    ;(deliveryTypes ?? []).forEach(type => {
        if(type?.value === undefined || type?.value === null)
            return
        subfields[`type_${type.value}`] = {
            label: `${prefix} Zone Time (${type.label})`,
            type: 'number'
        }
    })
    return {
        zone_time: {
            type: '!struct',
            label: `${prefix} Zone Time`,
            subfields
        }
    }
}

export const buildTimingConditionalConfig = ({mapZones, deliveryTypes, extraZoneIds, zoneGroups, conditionals, timingConditionalId}) => {
    return {
        ...MuiConfig,
        settings: {
            ...MuiConfig.settings,
            ...sharedQueryBuilderSettings,
        },
        // applyLeafLabel2 renders a saved condition by its own label rather than its full dotted path.
        fields: applyLeafLabel2({
            ...relationFlagFields(),
            // Timing rules reference only timing rules: a timing rule asking about a pricing rule
            // would be a category error, and the ids would collide besides.
            ...matchedRulesField(conditionals, timingConditionalId, 'timing_conditional_id'),
            zones_crossed: {
                label: 'Zones Crossed',
                type: 'number'
            },
            crossing_group: {
                label: 'Crossing Group',
                type: 'select',
                fieldSettings: {listValues: buildGroupListValues(zoneGroups)},
            },
            base_time: {
                type: '!struct',
                label: 'Base Time',
                subfields: {
                    default: {
                        label: 'Default Time (Selected Delivery Type)',
                        type: 'number'
                    }
                }
            },
            timing_inputs: {
                type: '!struct',
                label: 'Timing Inputs',
                subfields: {
                    zones_crossed_time: {label: 'Zone Crossing Time (Selected Type)', type: 'number'},
                    pickup_zone_selected_type_time: {label: 'Pickup Zone Time (Selected Type)', type: 'number'},
                    delivery_zone_selected_type_time: {label: 'Delivery Zone Time (Selected Type)', type: 'number'}
                }
            },
            delivery_type: {
                label: 'Delivery Type',
                type: 'select',
                fieldSettings: {listValues: buildDeliveryTypeListValues(deliveryTypes)}
            },
            pickup_address: {
                type: '!struct',
                label: 'Pickup Address',
                subfields: buildAddressSubfields('Pickup', {mapZones, extraZoneIds, zoneGroups, extraSubfields: buildZoneTimeSubfield('Pickup', deliveryTypes)})
            },
            delivery_address: {
                type: '!struct',
                label: 'Delivery Address',
                subfields: buildAddressSubfields('Delivery', {mapZones, extraZoneIds, zoneGroups, extraSubfields: buildZoneTimeSubfield('Delivery', deliveryTypes)})
            }
        })
    }
}
