function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
      .setTitle('TSPOTA Activator Registration')
      .setFaviconUrl('https://www.tspota.org/favicon.ico')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function getParks() {
  const props = PropertiesService.getScriptProperties();
  const SPREADSHEET_ID = props.getProperty('PARKS_SPREADSHEET_ID');
  const SHEET_NAME = props.getProperty('PARKS_SHEET_NAME') || 'Sheet1';
  
  const sheet = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName(SHEET_NAME);
  const data = sheet.getDataRange().getValues();
  // Remove header row
  data.shift();
  return data.map(row => ({
    reference: row[0],
    name: row[1]
  }));
}

function setSpreadsheetProperties({
  parksSpreadsheetId, 
  parksSheetName = 'Sheet1',
  registrationsSpreadsheetId,
  registrationsSheetName = 'Registrations'
}) {
  const props = PropertiesService.getScriptProperties();
  props.setProperties({
    'PARKS_SPREADSHEET_ID': parksSpreadsheetId,
    'PARKS_SHEET_NAME': parksSheetName,
    'REGISTRATIONS_SPREADSHEET_ID': registrationsSpreadsheetId,
    'REGISTRATIONS_SHEET_NAME': registrationsSheetName
  });
}

function saveRegistration(formData) {
  const props = PropertiesService.getScriptProperties();
  const SPREADSHEET_ID = props.getProperty('REGISTRATIONS_SPREADSHEET_ID');
  const SHEET_NAME = props.getProperty('REGISTRATIONS_SHEET_NAME') || 'Registrations';
  const sheet = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName(SHEET_NAME);
  const timestamp = new Date();
  
  // Parse locations JSON string back to object
  const locations = JSON.parse(formData.locations);
  
  // Format locations for spreadsheet - separate Friday, Saturday, and Sunday
  const fridayLocations = locations
    .filter(loc => loc.days.includes('Friday'))
    .map(loc => `${loc.reference} (${loc.name})`)
    .join('; ');
    
  const saturdayLocations = locations
    .filter(loc => loc.days.includes('Saturday'))
    .map(loc => `${loc.reference} (${loc.name})`)
    .join('; ');
    
  const sundayLocations = locations
    .filter(loc => loc.days.includes('Sunday'))
    .map(loc => `${loc.reference} (${loc.name})`)
    .join('; ');
  
  // Format modes array to string
  const modes = formData.modes.join(', ');
  
  const rowData = [
    timestamp,
    formData.callSign,
    formData.name,
    formData.email,
    formData.operatingClass,
    formData.powerClass,
    modes,
    fridayLocations,
    saturdayLocations,
    sundayLocations,
    formData.comments
  ];
  
  // Get all call signs from the sheet
  const data = sheet.getDataRange().getValues();
  const callSigns = data.slice(1).map(row => row[1]); // Exclude header row and extract call signs

  const existingCallSignIndex = callSigns.indexOf(formData.callSign);

  if (existingCallSignIndex > -1) { 
    // Call sign exists - Overwrite the row (adjusting for header)
    sheet.getRange(existingCallSignIndex + 2, 1, 1, rowData.length).setValues([rowData]); 
  } else {
    // New call sign - Append the row
    sheet.appendRow(rowData); 
  }

  return true; 
}