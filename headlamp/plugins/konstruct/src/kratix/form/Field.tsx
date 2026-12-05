import { TextField } from '@mui/material';

export interface FieldProps {
  name: string;
  label: string;
  value: string;
  onChange: (name: string, value: string) => void;
  error?: string;
  helperText?: string;
  required?: boolean;
  multiline?: boolean;
}

/** A text field. Shows the validation message, if any, in place of the help text. */
export default function Field({
  name,
  label,
  value,
  onChange,
  error,
  helperText,
  required,
  multiline,
}: FieldProps) {
  return (
    <TextField
      id={`field-${name}`}
      name={name}
      label={label}
      value={value}
      onChange={event => onChange(name, event.target.value)}
      error={!!error}
      helperText={error ?? helperText}
      required={required}
      multiline={multiline}
      minRows={multiline ? 3 : undefined}
      size="small"
      fullWidth
    />
  );
}
