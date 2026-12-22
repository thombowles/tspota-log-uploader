function doGet() {
  try {
    // Get the spreadsheet ID from the script properties
    var spreadsheetId = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
    if (!spreadsheetId) {
      throw new Error('Spreadsheet ID not found in script properties');
    }

    // Get the spreadsheet and the data
    var spreadsheet = SpreadsheetApp.openById(spreadsheetId);
    var sheet = spreadsheet.getSheetByName('Registrations');
    if (!sheet) {
      throw new Error('Sheet "Registrations" not found');
    }

    var data = sheet.getDataRange().getValues();

    // Remove the timestamp (index 0) and email (index 3) columns from the data array
    for (var i = 1; i < data.length; i++) {
      data[i].splice(0, 1); // Remove timestamp
      data[i].splice(2, 1); // Remove email (now at index 2 after timestamp removal)
    }

    // Build the HTML for the web app
    var html = HtmlService.createTemplateFromFile('index');
    html.data = data;
    return html.evaluate()
      .setTitle('TSPOTA Scheduled Activations')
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

// New function to generate and return CSV content
function generateCsv() {
  try {
    var spreadsheetId = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
    if (!spreadsheetId) {
      throw new Error('Spreadsheet ID not found in script properties');
    }

    var spreadsheet = SpreadsheetApp.openById(spreadsheetId);
    var sheet = spreadsheet.getSheetByName('Registrations');
    if (!sheet) {
      throw new Error('Sheet "Registrations" not found');
    }

    var data = sheet.getDataRange().getValues();

    // Define headers for CSV (excluding timestamp and email)
    var headers = [
      'Call',
      'Name',
      'Operating Class',
      'Power Class',
      'Modes',
      'Friday Parks',
      'Saturday Parks',
      'Sunday Parks',
      'Comments'
    ];

    // Process data: remove timestamp (index 0) and email (index 3)
    var csvData = data.map(row => {
      var newRow = row.slice(); // Copy row
      newRow.splice(0, 1); // Remove timestamp
      newRow.splice(2, 1); // Remove email
      return newRow;
    });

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