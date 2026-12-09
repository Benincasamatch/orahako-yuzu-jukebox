import { Button, Input, ResponsiveSelect } from '@orahako/ui-primitives';
import { Trash2 } from 'lucide-react';
import {
  DEFAULT_SERVER_URL,
  DEFAULT_SERVER_URLS,
  formatServerLabel,
  normalizeHttpBase,
} from './config';
import type { YuzuDictionary } from './i18n';

interface ServerUrlFieldProps {
  t: (key: keyof YuzuDictionary['zh']) => string;
  serverUrl: string;
  customServers: readonly string[];
  onChange: (value: string) => void;
  onRemoveCustomServer: (url: string) => void;
  inputId?: string;
  labelClassName?: string;
  nestedSelect?: boolean;
  selectClassName?: string;
  inputClassName?: string;
  inputName?: string;
  inputAutoComplete?: string;
  placeholder?: string;
}

export function ServerUrlField({
  t,
  serverUrl,
  customServers,
  onChange,
  onRemoveCustomServer,
  inputId,
  labelClassName = 'text-xs font-medium text-foreground',
  nestedSelect = false,
  selectClassName,
  inputClassName,
  inputName,
  inputAutoComplete,
  placeholder,
}: ServerUrlFieldProps) {
  const knownServers = [...DEFAULT_SERVER_URLS, ...customServers];
  const normalized = normalizeHttpBase(serverUrl);
  const selectedPreset = serverUrl.trim() && knownServers.includes(normalized) ? normalized : 'custom';
  const canRemoveSelected = selectedPreset !== 'custom' && customServers.includes(selectedPreset);
  const items = [
    ...DEFAULT_SERVER_URLS.map((url) => ({ value: url, label: formatServerLabel(url) })),
    ...customServers.map((url) => ({ value: url, label: formatServerLabel(url) })),
    { value: 'custom', label: t('customServer') },
  ];

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={inputId} className={labelClassName}>{t('serverUrl')}</label>
      <div className="flex min-w-0 items-center gap-2">
        <ResponsiveSelect
          id={inputId ? `${inputId}-preset` : undefined}
          value={selectedPreset}
          onValueChange={(value) => onChange(value === 'custom' ? '' : value)}
          items={items}
          title={t('serverUrl')}
          ariaLabel={t('serverUrl')}
          nested={nestedSelect}
          className={selectClassName ? `min-w-0 flex-1 ${selectClassName}` : 'min-w-0 flex-1'}
        />
        {canRemoveSelected && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t('removeCustomServer')}
            title={t('removeCustomServer')}
            onClick={() => {
              onRemoveCustomServer(selectedPreset);
              if (normalized === selectedPreset) {
                onChange(DEFAULT_SERVER_URL);
              }
            }}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        )}
      </div>
      <Input
        id={inputId}
        type="url"
        name={inputName}
        autoComplete={inputAutoComplete}
        value={serverUrl}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoCapitalize="none"
        spellCheck={false}
        className={inputClassName}
      />
    </div>
  );
}
