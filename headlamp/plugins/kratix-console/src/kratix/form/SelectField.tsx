import { TextField } from '@mui/material';

export interface SelectOption {
  value: string;
  label?: string;
}

export interface SelectFieldProps {
  name: string;
  label: string;
  value: string;
  options: SelectOption[];
  onChange: (name: string, value: string) => void;
  error?: string;
  helperText?: string;
  required?: boolean;
  /** Text of an empty first option, for a select that starts without a choice. */
  placeholder?: string;
}

/** A select with a fixed list of options, rendered as a native select. */
export default function SelectField({
  name,
  label,
  value,
  options,
  onChange,
  error,
  helperText,
  required,
  placeholder,
}: SelectFieldProps) {
  return (
    <TextField
      select
      id={`field-${name}`}
      name={name}
      label={label}
      value={value}
      onChange={event => onChange(name, event.target.value)}
      error={!!error}
      helperText={error ?? helperText}
      required={required}
      size="small"
      fullWidth
      SelectProps={{ native: true }}
      InputLabelProps={{ shrink: true }}
    >
      {placeholder !== undefined && (
        <option value="" disabled>
          {placeholder}
        </option>
      )}
      {options.map(option => (
        <option key={option.value} value={option.value}>
          {option.label ?? option.value}
        </option>
      ))}
    </TextField>
  );
}
