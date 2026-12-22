// Global variables
var logSubmissionSheetId = PropertiesService.getScriptProperties().getProperty('LOG_SUBMISSION_SHEET_ID'); // Assume this is set in script properties
var submissionSheet = SpreadsheetApp.openById(logSubmissionSheetId);
var archiveSheet = submissionSheet.getSheetByName('Archive');

// doGet function to serve the web app
function doGet() {
  return HtmlService.createTemplateFromFile('Index').evaluate()
    .setTitle('TSPOTA Certificate Download')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// Function to include HTML files
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

// Function to get unique years from Archive sheet
function getUniqueYears() {
  var data = archiveSheet.getDataRange().getValues();
  var years = new Set();
  for (var i = 1; i < data.length; i++) { // Skip header
    var year = data[i][0]; // Column A: Contest year
    if (year && year >= 2025) {
      years.add(year);
    }
  }
  var uniqueYears = Array.from(years).sort((a, b) => b - a); // Sort descending
  return uniqueYears;
}

// Server-side function to process form and generate certificate
function generateCertificate(callsign, year) {
  callsign = callsign.toUpperCase();
  year = parseInt(year);

  // Fetch data from Archive sheet for the selected year
  var data = archiveSheet.getDataRange().getValues();
  var yearData = data.filter(row => row[0] === year); // Filter by year

  if (yearData.length === 0) {
    throw new Error('No data found for the selected year.');
  }

  // Find the participant's row
  var participantRow = yearData.find(row => row[1].toUpperCase() === callsign);
  if (!participantRow) {
    throw new Error('No submission found for callsign ' + callsign + ' in ' + year + '.');
  }

  // Extract relevant data
  var totalScore = participantRow[4]; // Total Score (E)
  var operatorClass = participantRow[5]; // Operator Class (F)
  var parksActivated = participantRow[11] ? participantRow[11].split('\n') : []; // Parks Activated (L)
  var parksWorked = participantRow[12] ? participantRow[12].split('\n') : []; // Parks Worked (M)
  var k5lrkBonus = participantRow[17]; // K5LRK Bonus (R)
  var multipleParksBonus = participantRow[18]; // Multiple Parks Bonus (S)
  // var photoReportBonus = participantRow[19]; // Photo/Report Bonus (T) - Removed

  // Group by operator class and calculate position
  var classGroups = {};
  yearData.forEach(row => {
    var opClass = row[5];
    if (!classGroups[opClass]) {
      classGroups[opClass] = [];
    }
    classGroups[opClass].push({ callsign: row[1], score: row[4] });
  });

  // Sort each class by score descending
  for (var cls in classGroups) {
    classGroups[cls].sort((a, b) => b.score - a.score);
  }

  // Find position in class with dense ranking for ties
  var classEntries = classGroups[operatorClass] || [];
  var currentRank = 1;
  var previousScore = classEntries[0] ? classEntries[0].score : null;
  classEntries.forEach((entry, index) => {
    if (index > 0 && entry.score < previousScore) {
      currentRank = index + 1; // For standard ranking with skips, but wait
    } else if (index > 0 && entry.score === previousScore) {
      // Keep currentRank for tie
    } else {
      currentRank = index + 1;
    }
    entry.rank = currentRank;
    previousScore = entry.score;
  });
  // Adjust for dense: actually, to make ties share and next consecutive
  // Reset for dense
  currentRank = 1;
  previousScore = null;
  classEntries.forEach(entry => {
    if (previousScore !== null && entry.score < previousScore) {
      currentRank++;
    }
    entry.rank = currentRank;
    previousScore = entry.score;
  });

  var position = classEntries.find(entry => entry.callsign.toUpperCase() === callsign)?.rank || 0;
  var positionText = position > 0 ? getOrdinal(position) + ' Place' : 'Participant';

  // Calculate club aggregate scores
  var clubScores = new Map();
  yearData.forEach(row => {
    var club = row[3] ? row[3].toUpperCase() : null;
    if (club) {
      var current = clubScores.get(club) || 0;
      clubScores.set(club, current + row[4]);
    }
  });

  // Find winning club(s) with max score
  var maxScore = 0;
  var winningClubs = [];
  for (var [club, score] of clubScores) {
    if (score > maxScore) {
      maxScore = score;
      winningClubs = [club];
    } else if (score === maxScore) {
      winningClubs.push(club);
    }
  }

  // Determine earned certificates/bonuses
  var earnedCertificates = [];
  if (k5lrkBonus) earnedCertificates.push('K5LRK Special Event Certificate');
  if (parksActivated.length >= 5) earnedCertificates.push('Activate 5 Parks Certificate');
  if (parksWorked.length >= 5) earnedCertificates.push('Work 5 Parks Certificate');
  if (multipleParksBonus) earnedCertificates.push('Multiple Parks Bonus');
  // Photo/Report Bonus removed

  // Check for Club Aggregate Award
  var participantClub = participantRow[3] ? participantRow[3].toUpperCase() : null;
  if (participantClub && winningClubs.includes(participantClub)) {
    earnedCertificates.push(`Club Aggregate Award (${participantClub}) - Score: ${maxScore}`);
  }

  // Generate PDF using a template Google Doc
  var templateDocId = PropertiesService.getScriptProperties().getProperty('TEMPLATE_DOC_ID'); // Get from script properties
  if (!templateDocId) {
    throw new Error('Template Doc ID not set in script properties. Please set it using PropertiesService.getScriptProperties().setProperty("TEMPLATE_DOC_ID", "your_doc_id_here");');
  }
  var templateDoc = DriveApp.getFileById(templateDocId);
  var copyDoc = templateDoc.makeCopy('TSPOTA Certificate - ' + callsign + ' - ' + year);
  var doc = DocumentApp.openById(copyDoc.getId());
  var body = doc.getBody();

  // Get current date formatted as "Month Day, Year"
  var currentDate = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'MMMM d, yyyy');

  // Replace placeholders in the template
  body.replaceText('{{CALLSIGN}}', callsign);
  body.replaceText('{{YEAR}}', year);
  body.replaceText('{{POSITION}}', positionText);
  body.replaceText('{{CLASS}}', operatorClass);
  body.replaceText('{{SCORE}}', totalScore);
  body.replaceText('{{CURRENTDATE}}', currentDate);
  body.replaceText('{{CERTIFICATES}}', earnedCertificates.length > 0 ? earnedCertificates.join('\n') : 'None');

  doc.saveAndClose();

  // Convert to PDF blob without saving as a file
  var pdfBlob = copyDoc.getAs(MimeType.PDF);

  // Clean up temporary doc
  DriveApp.getFileById(copyDoc.getId()).setTrashed(true);

  // Return base64 encoded PDF and name for client-side download
  return {
    base64: Utilities.base64Encode(pdfBlob.getBytes()),
    name: 'TSPOTA_Certificate_' + callsign + '_' + year + '.pdf'
  };
}

// Helper function for ordinal numbers (1st, 2nd, etc.)
function getOrdinal(n) {
  var s = ['th', 'st', 'nd', 'rd'];
  var v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}