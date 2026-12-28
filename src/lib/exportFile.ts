import { Platform, Share } from 'react-native';

/** Comparte un CSV: en el celular abre el menú de compartir; en la página web lo descarga. */
export async function exportCsvFile(name: string, csv: string) {
  if (Platform.OS !== 'web') {
    await Share.share({ title: name, message: csv });
    return;
  }
  // El BOM hace que Excel muestre bien los acentos
  const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
