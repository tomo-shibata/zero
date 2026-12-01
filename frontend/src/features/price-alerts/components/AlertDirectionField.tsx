import { useId } from 'react'
import type { AlertDirection, AlertKind } from '../../../entities/price-alert/model'
import { directionOptions } from '../lib/alertConditionForm'

const DIRECTION_LABEL = '向き'

type AlertDirectionFieldProps = {
  kind: AlertKind
  direction: AlertDirection
  onDirectionChange: (direction: AlertDirection) => void
}

/** 条件を足すダイアログの「向き」の欄（要件2 の表の向きのラジオ）。 */
export function AlertDirectionField({ kind, direction, onDirectionChange }: AlertDirectionFieldProps) {
  const directionName = useId()

  return (
    <fieldset className="add-alert-dialog__field">
      <legend>{DIRECTION_LABEL}</legend>
      <div className="add-alert-dialog__choices">
        {directionOptions(kind).map((option) => (
          <label key={option.value} className="add-alert-dialog__choice">
            <input
              type="radio"
              name={directionName}
              checked={direction === option.value}
              onChange={() => onDirectionChange(option.value)}
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
