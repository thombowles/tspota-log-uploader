function doGet() {
  try {
    // Get the spreadsheet ID from the script properties
    var spreadsheetId = PropertiesService.getScriptProperties().getProperty('PARKS_SPREADSHEET_ID');
    if (!spreadsheetId) {
      throw new Error('Parks spreadsheet ID not found in script properties');
    }

    // Get the spreadsheet and the data
    var spreadsheet = SpreadsheetApp.openById(spreadsheetId);
    var sheet = spreadsheet.getSheetByName('Parks'); // Make sure this matches your sheet name
    if (!sheet) {
      throw new Error('Sheet "Parks" not found');
    }

    var data = sheet.getDataRange().getValues();

    // Build the HTML for the web app
    var html = HtmlService.createTemplateFromFile('index');
    html.data = data;
    return html.evaluate()
      .setTitle('TSPOTA Parks Directory')
      .setFaviconUrl('https://www.google.com/favicon.ico') // Replace with your favicon URL
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  } catch (error) {
    // Log the error and return an error page
    console.error(error);
    return HtmlService.createHtmlOutput(
      '<div style="color: red; padding: 20px;">' +
      'An error occurred: ' + error.message +
      '</div>'
    );
  }
}

// Function to generate and return CSV content (first two columns only)
function generateCsv() {
  try {
    var spreadsheetId = PropertiesService.getScriptProperties().getProperty('PARKS_SPREADSHEET_ID');
    if (!spreadsheetId) {
      throw new Error('Parks spreadsheet ID not found in script properties');
    }

    var spreadsheet = SpreadsheetApp.openById(spreadsheetId);
    var sheet = spreadsheet.getSheetByName('Parks');
    if (!sheet) {
      throw new Error('Sheet "Parks" not found');
    }

    var data = sheet.getDataRange().getValues();

    // Define headers for CSV (first two columns only)
    var headers = ['Park Reference', 'Park Name'];

    // Process data: take only the first two columns
    var csvData = data.map(row => row.slice(0, 2));

    // Escape CSV values (handle commas, quotes, newlines)
    function escapeCsvValue(value) {
      if (value === null || value === undefined) return '';
      var str = value.toString();
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        str = '"' + str.replace(/"/g, '""') + '"';
      }
      return str;
    }

    // Generate CSV string
    var csvContent = headers.map(escapeCsvValue).join(',') + '\n';
    for (var i = 1; i < csvData.length; i++) { // Skip header row
      csvContent += csvData[i].map(escapeCsvValue).join(',') + '\n';
    }

    return csvContent;
  } catch (error) {
    console.error(error);
    throw new Error('Failed to generate CSV: ' + error.message);
  }
}