import { azureResourceForm } from './azureResourceForm';

export const keyVaultForm = azureResourceForm({
  kind: 'KeyVaultRequest',
  title: 'Azure Key Vault',
  description: 'A Key Vault in a new or an existing resource group',
  resourceGroupChoice: true,
  nameSuffix: 'kv',
  namingHelp: 'The vault is named kv-<application name>-<environment>.',
});

export const storageAccountForm = azureResourceForm({
  kind: 'StorageAccountRequest',
  title: 'Azure Storage Account',
  description:
    'A storage account in a new or an existing resource group, provisioned by Crossplane',
  resourceGroupChoice: true,
  nameSuffix: 'sa',
  namingHelp: 'The account is named tek<application name><environment>sa.',
});

export const storageAccountTerraformForm = azureResourceForm({
  kind: 'StorageAccountTerraformRequest',
  title: 'Azure Storage Account (Terraform)',
  description: 'A storage account in your team resource group, provisioned by Terraform',
  nameSuffix: 'sa-tf',
  namingHelp: 'The account name is derived from the application name and environment.',
});
