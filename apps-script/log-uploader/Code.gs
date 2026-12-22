// Global Variables (Pulling from Script Properties)
var validParksSheetId = PropertiesService.getScriptProperties().getProperty('VALID_PARKS_SHEET_ID');
var logSubmissionSheetId = PropertiesService.getScriptProperties().getProperty('LOG_SUBMISSION_SHEET_ID');
var adifPhotoFolderId = PropertiesService.getScriptProperties().getProperty('ADIF_PHOTO_FOLDER_ID');
var contestStartUtc = PropertiesService.getScriptProperties().getProperty('CONTEST_START_UTC');
var contestEndUtc = PropertiesService.getScriptProperties().getProperty('CONTEST_END_UTC');
var parksSheet = SpreadsheetApp.openById(validParksSheetId).getSheetByName('Parks');
var logsSheet = SpreadsheetApp.openById(logSubmissionSheetId).getSheetByName('Logs');


var lastRow = parksSheet.getLastRow();
var parkValues = parksSheet.getRange(2, 1, lastRow - 1, 1).getValues(); // Assuming park numbers are in the first column
const validParks = new Set(parkValues.map(row => row[0].toUpperCase()));

// initialte hashmap for duplicate qso checking (used by isDuplicateQso function)
const qsoHashMap = new Map();

// Global array to store all validated QSOs
var validatedQsos = [];

// array of google drive file URLS and filenames of log files and photos
var fileUrls = [];

// doGet function (required for web apps)
function doGet() {
  return HtmlService.createTemplateFromFile('HTML').evaluate()
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function processLogSubmissions(formData, fileBlobs, originalFilenames) {
  try {
    // Set timestamp for file renaming and other logic and make a formated version
    var timestamp = new Date(); // Get current time
    var formattedTimestamp = Utilities.formatDate(timestamp, 'UTC', 'yyyy-MM-dd@HH:mm:ss\'Z\''); // Format timestamp

    // temporariliy just used filenames instead of parsing the JSON, to see if that works
    var parsedOriginalFilenames = formData.originalFilenames;

    // Initialize validatedQsos array
    validatedQsos = [];

    // Process each uploaded ADIF file
    var validationResults = [];

    // Process each uploaded file
    for (var i = 0; i < fileBlobs.length; i++) {
      var base64String = fileBlobs[i];
      Logger.log("Processing file #" + (i+1) + " of " + fileBlobs.length);
      
      try {
        if (typeof base64String === 'string' && base64String.startsWith('data:')) {
          var base64Parts = base64String.split(',');
          if (base64Parts.length > 1) {
            var mimeTypeParts = base64Parts[0].split(':');
            if (mimeTypeParts.length > 1) {
              var mimeType = mimeTypeParts[1].split(';')[0];
              Logger.log("File MIME type: " + mimeType);

              // Check if it's an image file
              if (mimeType.startsWith('image/')) {
                Logger.log("Processing as photo");
                var savedToDrivePhotoFilename = formData.callsign + 
                                      "_Photo_" + 
                                      formattedTimestamp + 
                                      "_" + 
                                      parsedOriginalFilenames[i];

                var photoBlob = Utilities.newBlob(
                  Utilities.base64Decode(base64Parts[1]), 
                  mimeType, 
                  savedToDrivePhotoFilename
                );
                
                // Save photo and update formData
                saveToDrive(photoBlob, savedToDrivePhotoFilename);
                formData.photoUrl = savedToDrivePhotoFilename;
                Logger.log("Photo saved: " + formData.photoUrl);
              

              } else if (isAdifFile(base64String, parsedOriginalFilenames[i])) {
                // HANDLE AS ADIF
                Logger.log("processing ADIF File");

                var blob = Utilities.newBlob(Utilities.base64Decode(base64String.split(',')[1]), mimeType, parsedOriginalFilenames[i]);
                // Logger.log("Processing file: " + blob.getName() + ", Original Filename: " + parsedOriginalFilenames[i] + ", Index: " + i);

                // Validate the ADIF file
                var adifValidationResult = validateAdifFile(blob);
                
                // RENAME ADIF FILE THAT GETS SAVED TO DRIVE. IF INVALID, ADD THAT TO THE NAME.
                // BUT RETAIN ORIGINAL NAME FOR FURTHER PROCESSING SO THAT THE FILENAME IN THE SUMMARY OUTPUT IS RECOGNIZABLE BY THE USER
                Logger.log("formatting filename for Drive storage");
                var savedToDriveAdifFilename = formData.callsign + 
                                      "_log_" + 
                                      (adifValidationResult.isValid ? "" : "INVALID_") + 
                                      formattedTimestamp + 
                                      "_" + 
                                      parsedOriginalFilenames[i];
                Logger.log("savedToDriveAdifFilename is: " + savedToDriveAdifFilename);

                Logger.log("creating savedToDriveAdifBlob for GDrive...");
                var savedToDriveAdifBlob = Utilities.newBlob(Utilities.base64Decode(base64String.split(',')[1]), mimeType, savedToDriveAdifFilename); // Use new filename here

                // SAVE THE ADIF IN GOOGLE DRIVE
                Logger.log("before passing to saveToDrive...");
                saveToDrive(savedToDriveAdifBlob, savedToDriveAdifFilename);
                Logger.log("back from savedToDrive");
                if (adifValidationResult.isValid) {
                  
                  // If the ADIF file is valid, proceed to validate QSOs individually
                  var qsos = parseAdif(blob.getDataAsString());

                  // Apply fallback logic for sig_info from comment (for WSJTX QSOs)
                  for (var j = 0; j < qsos.length; j++) {
                    var qso = qsos[j];
                    // Check if sig_info is missing or not a valid park format (e.g., US-####)
                    if (!qso['sig_info'] || !/US-\d{4}/i.test(qso['sig_info'])) {
                        var comment = qso['comment'] || '';
                        // Look for a park identifier in the comment (e.g., US-3052)
                        var match = comment.match(/US-\d{4}/i);
                        if (match) {
                            qso['sig_info'] = match[0].toUpperCase(); // Set sig_info to the park (e.g., "US-3052")
                        }
                    }
                  }

                  var qsoValidationResults = [];

                  for (var j = 0; j < qsos.length; j++) {
                    var qso = qsos[j];
                    var qsoValidationResult = {
                      qso: qso,
                      isValid: true,
                      errors: []
                    };

                    // Validate individual QSO
                    Logger.log("qso passed to validateQSO: " + JSON.stringify(qso))
                    var errors = validateQso(formData, qso, parsedOriginalFilenames[i]);
                    if (errors.length > 0) {
                      qsoValidationResult.isValid = false;
                      qsoValidationResult.errors = errors;
                    }
                    // Logger.log("qso returned from validateQSO: " + JSON.stringify(qsoValidationResult));
                    qsoValidationResults.push(qsoValidationResult);
                  }

                  // Add the QSO validation results to the file validation result
                  adifValidationResult.qsos = qsoValidationResults;
                  validationResults.push(adifValidationResult);
                } else {
                  // If the ADIF file is not valid, add only the file validation result
                  validationResults.push(adifValidationResult);
                }
              } else {
                Logger.log("Unknown base64String format: " + base64String);
              }
            } else {
              Logger.log("Error: Invalid mimeTypeParts: " + JSON.stringify(mimeTypeParts));
            }
          } else {
            Logger.log("Error: Invalid base64String format: " + base64String);
          }
        } else {
          Logger.log("Invalid base64String: " + base64String);
        }
      } catch (error) {
        Logger.log("Error processing base64String: " + error.toString() + ", base64String: " + base64String);
      }
    }

    // Log before score calculation
    Logger.log("File processing complete. Starting score calculation");
    Logger.log("Validation Results: " + JSON.stringify(validationResults));

    // Calculate overall score
    var overallScore = calculateOverallScore(validationResults, formData);
    Logger.log("Score calculation complete: " + JSON.stringify(overallScore));

    // SAVE RESULTS TO GOOGLE DRIVE
    storeSubmissionData(formData, overallScore, fileUrls);

    // Return results explicitly with success flag
    var response = {
      success: true,
      overallScore: overallScore,
      message: "Processing complete"
    };

    Logger.log("Returning stringified response: " + JSON.stringify(response));
    Logger.log("Returning non-stringified response: " + response);

    return JSON.stringify(response);

  } catch (error) {
    Logger.log("Fatal error in processLogSubmissions: " + error.toString());
    Logger.log("Error stack: " + error.stack);
    return {
      success: false,
      error: error.toString(),
      message: "Processing failed",
      overallScore: null
    };
  }   
}

// Helper function to save files to google drive
function saveToDrive(blob, filename){
  var file = DriveApp.getFolderById(adifPhotoFolderId).createFile(blob);
  var savedFileDetails = {
    filename: filename,
    fileUrl: file.getDownloadUrl()
  };
  fileUrls.push(savedFileDetails);
  Logger.log("Saved file to drive: " + savedFileDetails.filename); // Log new filename
}

// helper function to see if the file is ADIF
function isAdifFile(base64String, filename) {
  // Check MIME type first
  const validMimeTypes = [
    'data:application/octet-stream',
    'data:application/smartsdradi',
    'data:text/plain',
    'data:application/adi',
    'data:application/x-adi',
    'data:application/adif',
    'data:text/adi',
    'data:text/adif'
  ];
  
  const hasSupportedMime = validMimeTypes.some(mimeType => 
    base64String.startsWith(mimeType)
  );
  
  if (hasSupportedMime) return true;
  
  // Fallback to extension check if MIME type not recognized
  if (filename) {
    const ext = filename.toLowerCase().split('.').pop();
    return ext === 'adi' || ext === 'adif';
  }
  
  return false;
}

function validateAdifFile(blob) {
  Logger.log("Starting validateAdifFile for " + blob.getName());
  var adifContent = blob.getDataAsString();
  var fileName = blob.getName();
  var fileValidationResult = {
    fileName: fileName,
    isValid: true,
    errors: []
  };

  // Log the first 200 characters of content for debugging
  Logger.log("First 200 chars of ADIF content: " + adifContent.substring(0, 200));

  // Check for basic ADIF structure
  if (!adifContent || adifContent.trim() === "") {
    fileValidationResult.isValid = false;
    fileValidationResult.errors.push('Empty ADIF file');
    Logger.log("Empty ADIF file detected");
    return fileValidationResult;
  }

  // Check for <EOH> tag (Basic ADIF structural check)
  if (adifContent.indexOf('<EOH>') === -1 && adifContent.indexOf('<eoh>') === -1) {
    fileValidationResult.isValid = false;
    fileValidationResult.errors.push('Invalid ADIF file: Missing <EOH> tag.');
    Logger.log("Missing EOH tag");
  }

  // Check for at least one <EOR> tag
  if (adifContent.indexOf('<EOR>') === -1 && adifContent.indexOf('<eor>') === -1) {
    fileValidationResult.isValid = false;
    fileValidationResult.errors.push('Invalid ADIF file: No QSO records found (missing <EOR> tag).');
    Logger.log("Missing EOR tag");
  }

  Logger.log("Validation result: " + JSON.stringify(fileValidationResult));
  return fileValidationResult;
}


function parseAdif(adifContent) {
  // Find the end of the header (case-insensitive)
  const headerEndIndex = adifContent.search(/<eoh>/i);
  if (headerEndIndex === -1) {
    Logger.log("No EOH tag found");
    return [];
  }

  // Extract content after <EOH>
  const qsoContent = adifContent.substring(headerEndIndex + 5);

  // Split into QSO records (case-insensitive)
  const qsoRecords = qsoContent.split(/<eor>/i);

  // Regex to parse fields in each QSO record
  const fieldRegex = /<([^:>]+):(\d+)(?::[^>]+)?>([^<]+)/gi;

  // Parse each QSO record
  const qsos = [];
  for (let record of qsoRecords) {
    record = record.trim();
    if (record === "") continue;
    const qso = {};
    let match;
    while ((match = fieldRegex.exec(record)) !== null) {
      const [, fieldName, length, value] = match;
      qso[fieldName.toLowerCase()] = value.trim();
    }
    if (Object.keys(qso).length > 0) {
      qsos.push(qso);
    }
  }

  // Log for debugging (optional)
  Logger.log("Number of QSO records found: " + qsoRecords.length);
  Logger.log("Total QSOs parsed: " + qsos.length);

  return qsos;
}

// Helper function to extract park identifier from sig_info with fallbacks to APP_N1MM_EXCHANGE1 and comment
function extractSigInfoPark(qso) {
  const parkRegex = /US-?\d{4}/i; // Match US-#### or US#### (case-insensitive)
  const fieldsToCheck = ['sig_info', 'app_n1mm_exchange1', 'comment'];

  for (const field of fieldsToCheck) {
    const fieldValue = qso[field.toLowerCase()] || '';
    if (!fieldValue) continue;

    // Check if the field matches the park format (with or without hyphen)
    const match = fieldValue.match(parkRegex);
    if (match) {
      const park = match[0].toUpperCase(); // Standardize to uppercase
      // Ensure hyphen is present
      if (!park.includes('-')) {
        return park.slice(0, 2) + '-' + park.slice(2); // Convert US3051 to US-3051
      }
      return park; // Return as-is if hyphen already present (e.g., US-3051)
    }
  }

  return null; // No valid park identifier found
}

function validateQso(formData, qso, filename) {
  var errors = [];
  Logger.log("Validating QSO: " + JSON.stringify(qso));
  Logger.log("Filename received: " + filename);

  // Extract filename details for callsign and park
  var extractedCallsign = null;
  var extractedPark = null;
  var filenameMatch = filename.match(/([a-zA-Z0-9\-\/]+)@(US-?\d{4}).*(?:\.adi|\.adif)/i);
  if (filenameMatch) {
    extractedCallsign = filenameMatch[1].replace(/[-\/\s]/g, ''); // Remove hyphens, slashes, and spaces
    extractedPark = filenameMatch[2];
    // Normalize park format (add hyphen if missing)
    if (!extractedPark.includes('-')) {
      extractedPark = extractedPark.slice(0, 2) + '-' + extractedPark.slice(2);
    }
    // Remove any spaces from extracted park
    extractedPark = extractedPark.replace(/\s/g, '');
    Logger.log("Extracted from filename - Callsign: " + extractedCallsign + ", Park: " + extractedPark);
  } else {
    Logger.log("Filename parse failed: " + filename);
  }

  // If my_sig_info is missing, set it from filename
  if (!qso['my_sig_info'] && extractedPark) {
    qso['my_sig_info'] = extractedPark.toUpperCase();
  }

  // Park references are the same park in any letter case (Us-3000 is US-3000),
  // so compare and count them in upper case.
  if (qso['my_sig_info']) {
    qso['my_sig_info'] = qso['my_sig_info'].toUpperCase();
  }
  if (qso['sig_info']) {
    qso['sig_info'] = qso['sig_info'].toUpperCase();
  }

  // 1. Validate Callsign (critical field)
  var stationCallsign = qso['station_callsign'] || qso['operator'] || extractedCallsign;
  var formCallsign = formData.callsign;
  if (!stationCallsign) {
    errors.push('No callsign found in QSO or filename');
  } else if (stationCallsign.toUpperCase() !== formCallsign.toUpperCase()) {
    errors.push('Callsign mismatch: Form:' + formCallsign + ', Log:' + stationCallsign);
  }

  // 2. Validate Park Information
  var isActivator = formData.operatorClass !== 'SO';
  var sigInfoPark = extractSigInfoPark(qso);
  if (sigInfoPark) {
    qso['sig_info'] = sigInfoPark; // Update qso object for scoring
  }
  var mySigInfoPark = qso['my_sig_info'] ? qso['my_sig_info'].toUpperCase() : null;

  if (isActivator) {
    // For activators, my_sig_info is required and must be valid
    if (!mySigInfoPark) {
      errors.push('Missing my_sig_info for activator');
    } else if (!/US-\d{4}/.test(mySigInfoPark)) {
      errors.push('Invalid my_sig_info format for activator: ' + mySigInfoPark);
    } else if (!isValidPark(mySigInfoPark)) {
      errors.push('Activated park not valid: ' + mySigInfoPark);
    }
    // sig_info is optional; log issues but don’t invalidate QSO
    if (sigInfoPark) {
      if (!/US-\d{4}/.test(sigInfoPark)) {
        Logger.log('Invalid worked park format (QSO still valid): ' + sigInfoPark);
        qso['sig_info'] = null; // Clear invalid sig_info
      } else if (!isValidPark(sigInfoPark)) {
        Logger.log('Worked park not valid (QSO still valid): ' + sigInfoPark);
        qso['sig_info'] = null; // Clear invalid sig_info
      }
    }
  } else {
    // For hunters, sig_info is required
    if (!sigInfoPark) {
      errors.push('Missing park info in sig_info, APP_N1MM_EXCHANGE1, or comment');
    } else if (!/US-\d{4}/.test(sigInfoPark)) {
      errors.push('Invalid park format in sig_info, APP_N1MM_EXCHANGE1, or comment: ' + sigInfoPark);
    } else if (!isValidPark(sigInfoPark)) {
      errors.push('Park not in valid parks list: ' + sigInfoPark);
    }
  }

  // 3. Validate Date/Time (critical field)
  var qsoDateTime = getQsoDateTime(qso);
  if (!qsoDateTime) {
    errors.push('Missing date/time');
  } else if (!isWithinContestPeriod(qsoDateTime)) {
    errors.push('QSO outside contest period');
  }

  // 4. Validate Frequency (critical field)
  var qsoFreq = parseFloat(qso['freq']);
  if (qso['band'] && !qsoFreq) {
    qsoFreq = handleBand(qso['band'], 'getCenter');
  }
  if (!handleBand(qsoFreq, 'validate')) {
    if (isNaN(qsoFreq)) {
      errors.push('Missing frequency/band information');
    } else {
      errors.push('Invalid frequency or band');
    }
  }

  // 5. Check for Duplicates (critical field)
  if (isDuplicateQso(qso, formData, isActivator)) {
    errors.push('Duplicate');
  }

  if (errors.length > 0) {
    Logger.log("Validation errors: " + errors.join('; '));
  }
  return errors;
}


// Consolidated band handling function
function handleBand(input, operation = 'validate') {
  // Define all contest band information
  const bandData = {
    '160M': { low: 1.8, high: 2.0, center: 1.9 },
    '80M': { low: 3.5, high: 4.0, center: 3.75 },
    '40M': { low: 7.0, high: 7.3, center: 7.15 },
    '20M': { low: 14.0, high: 14.35, center: 14.175 },
    '15M': { low: 21.0, high: 21.45, center: 21.225 },
    '10M': { low: 28.0, high: 29.7, center: 28.85 },
    '6M': { low: 50.0, high: 54.0, center: 52.0 },
    '2M': { low: 144.0, high: 148.0, center: 146.0 },
    '1.25M': { low: 222.0, high: 225.0, center: 223.5 },
    '70CM': { low: 420.0, high: 450.0, center: 435.0 }
  };

  // Helper function to normalize band name
  const normalizeBandName = (band) => {
    if (!band) return null;
    return band.toString().toUpperCase().replace(/\s+/g, '');
  };

  // Handle different operations
  switch (operation) {
    case 'validate': {
      // If input is null or undefined, return false
      if (input == null) return false;
      
      // If input is a band name, check if it's valid
      if (typeof input === 'string') {
        const normalizedBand = normalizeBandName(input);
        return Boolean(bandData.hasOwnProperty(normalizedBand));
      }
      
      // If input is a frequency, check if it falls within any valid band
      const freq = parseFloat(input);
      if (isNaN(freq)) return false;
      
      return Boolean(Object.values(bandData).some(band => 
        freq >= band.low && freq <= band.high
      ));
    }

    case 'getCenter': {
      // Get center frequency for a band
      const normalizedBand = normalizeBandName(input);
      return bandData[normalizedBand]?.center || null;
    }

    case 'getBand': {
      // Get band name from frequency
      const freq = parseFloat(input);
      if (isNaN(freq)) return null;
      for (const [bandName, data] of Object.entries(bandData)) {
        if (freq >= data.low && freq <= data.high) {
          return bandName;
        }
      }
      return null;
    }

    case 'getBandData': {
      // Return full band data for a band name
      const normalizedBand = normalizeBandName(input);
      return bandData[normalizedBand] || null;
    }

    default:
      return null;
  }
}

// Helper function to check if a park is valid using parkValues list pulled at top of the script
function isValidPark(park) {
  return validParks.has(park.toUpperCase());
}

// Helper function to convert QSO_DATE and TIME_ON to a JavaScript Date object
function getQsoDateTime(qso) {
  var qsoDate = qso['qso_date'];
  var timeOn = qso['time_on'];
  // Logger.log('QSO Date:' + qsoDate);
  // Logger.log('QSO Time:' + timeOn);

  if (!qsoDate || !timeOn) return null;

  var year = parseInt(qsoDate.substring(0, 4));
  var month = parseInt(qsoDate.substring(4, 6)) - 1; // Month is 0-indexed
  var day = parseInt(qsoDate.substring(6, 8));
  var hour = parseInt(timeOn.substring(0, 2));
  var minute = parseInt(timeOn.substring(2, 4));
  var second = timeOn.length >= 6 ? parseInt(timeOn.substring(4, 6)) : 0;

  return new Date(Date.UTC(year, month, day, hour, minute, second));
}

// Helper function to check if a date/time is within the contest period
function isWithinContestPeriod(dateTime) {
  // Parse contest start and end times explicitly as UTC
  var start = new Date(contestStartUtc.replace(' ', 'T') + 'Z'); // e.g., "2025-04-12T13:00:00Z"
  var end = new Date(contestEndUtc.replace(' ', 'T') + 'Z');     // e.g., "2025-04-14T00:59:59Z"
  return dateTime >= start && dateTime <= end;
}

function isDuplicateQso(qso, formData, isActivator) {
  const key = `${qso.band || qso.freq}-${qso.mode}-${qso.call}-${isActivator ? qso.my_sig_info : qso.sig_info}`;
  if (qsoHashMap.has(key)) return true;
  qsoHashMap.set(key, qso);
  validatedQsos.push({ qso, formData });
  return false;
}

function calculateOverallScore(validationResults, formData) {
  if (!validationResults || !formData) {
      Logger.log("Missing required parameters in calculateOverallScore");
      Logger.log("validationResults:", validationResults);
      Logger.log("formData:", formData);
      throw new Error("Missing required parameters for score calculation");
  }
  Logger.log("validationResults received by calculateOverallScore:" + validationResults);
  var scoringDetails = {
    // Basic QSO Statistics
    totalValidQsos: 0,
    cwQsos: 0,
    phoneQsos: 0,
    digitalQsos: 0,
    qsoPoints: 0,
    
    // Operator Info
    operatorClass: formData.operatorClass,
    powerClass: formData.powerClass,
    
    // Multipliers
    powerMultiplier: 0,
    parksWorkedMultiplier: 0,
    parksActivatedMultiplier: 0,
    
    // Parks Lists
    uniqueParksWorked: new Set(),
    uniqueParksActivated: new Set(),
    
    // Bonus Points
    k5lrkBonus: false,
    activatorMultiParkBonus: false,
    hunterMultiParkBonus: false,
    photoReportBonus: false,
    totalBonusPoints: 0,
    
    // Error Tracking
    invalidQsos: [],
    errors: [],
    
    // Score Components
    qsoScore: 0,
    totalScore: 0,
    
    // Detailed Park Tracking for all participants
    hunterActivatorParkMap: new Map(),

    // retain submitted filenames for use downstream
    submittedFilenames: []
  };

  const isActivator = formData.operatorClass !== 'SO';

  // Set power multiplier
  switch(formData.powerClass) {
    case 'QRP':
      scoringDetails.powerMultiplier = 3;
      break;
    case 'LOW':
      scoringDetails.powerMultiplier = 2;
      break;
    case 'HIGH':
      scoringDetails.powerMultiplier = 1;
      break;
  }

  // Process each validation result
  for (const fileResult of validationResults) {
    // add filenames to submittedFilenames array
    // dismiss any invalid files
    if (!fileResult.isValid) {
      scoringDetails.errors.push({
        fileError: true,
        fileName: fileResult.fileName,
        errors: fileResult.errors
      });
      continue;
    }

    // Process QSOs in each valid file
    for (const qsoResult of fileResult.qsos) {
      // store any invalid qsos
      if (!qsoResult.isValid) {
        scoringDetails.invalidQsos.push({
          fileName: fileResult.fileName,
          qso: qsoResult.qso,
          errors: qsoResult.errors,
          timestamp: getQsoDateTime(qsoResult.qso)
        });
        continue;
      }

      const qso = qsoResult.qso;
      scoringDetails.totalValidQsos++;

      // Calculate QSO points based on mode
      const mode = qso.mode?.toUpperCase();
      if (mode === 'CW') {
        scoringDetails.cwQsos++;
        scoringDetails.qsoPoints += 2;
      } else if (mode === 'SSB' || mode === 'FM' || mode === 'AM') {
        scoringDetails.phoneQsos++;
        scoringDetails.qsoPoints += 1;
      } else if (mode) { // All other modes count as digital
        scoringDetails.digitalQsos++;
        scoringDetails.qsoPoints += 1;
      }

      // Count parks worked toward multiplier ONLY IF THE PARK IS VALID
      const workedPark = qso.sig_info;
      if (workedPark) {
        if (isValidPark(workedPark)) { 
          scoringDetails.uniqueParksWorked.add(workedPark);
        }
      }

      // Track parks activated (for activators)
      if (isActivator) {
        const activatedPark = qso.my_sig_info;
        if (activatedPark) {
          scoringDetails.uniqueParksActivated.add(activatedPark);
        }
      }

      // Check for K5LRK bonus
      if (qso.call?.toUpperCase() === 'K5LRK') {
        scoringDetails.k5lrkBonus = true;
      }

      // Track activator-park combinations for all participants
      if (qso.call) {
        const activatorCall = qso.call.toUpperCase();
        if (!scoringDetails.hunterActivatorParkMap.has(activatorCall)) {
          scoringDetails.hunterActivatorParkMap.set(activatorCall, new Set());
        }
        if (workedPark) {
          scoringDetails.hunterActivatorParkMap.get(activatorCall).add(workedPark);
        }
      }
    }
  }

  // Calculate multipliers
  scoringDetails.parksWorkedMultiplier = scoringDetails.uniqueParksWorked.size;
  
  if (isActivator) {
    scoringDetails.parksActivatedMultiplier = scoringDetails.uniqueParksActivated.size;
  }
  
  // Add K5LRK bonus points
  if (scoringDetails.k5lrkBonus) {
    scoringDetails.totalBonusPoints += 5;
  }

  // Check same-activator-3-parks bonus for everyone
  for (const [activator, parksWorked] of scoringDetails.hunterActivatorParkMap) {
    if (parksWorked.size >= 3) {
      scoringDetails.hunterMultiParkBonus = true;
      scoringDetails.totalBonusPoints += 50;
      scoringDetails.hunterBonusActivator = {
        call: activator,
        parkCount: parksWorked.size,
        parks: Array.from(parksWorked)
      };
      break;  // Only count first qualifying activator
    }
  }
    
  // Additional activator bonus for activating 3+ parks
  if (isActivator && scoringDetails.uniqueParksActivated.size >= 3) {
    scoringDetails.activatorMultiParkBonus = true;
    scoringDetails.totalBonusPoints += 50;
  }
    
  // Photo and activation report bonus for activators
  if (isActivator && formData.photoUrl && formData.activationReport) {
    scoringDetails.photoReportBonus = true;
    scoringDetails.totalBonusPoints += 50;
  }

  // Calculate QSO Score
  scoringDetails.qsoScore = scoringDetails.qsoPoints * 
                            (scoringDetails.powerMultiplier + 
                            scoringDetails.parksWorkedMultiplier + 
                            (isActivator ? scoringDetails.parksActivatedMultiplier : 0)); // only count parks activated mult for activators

  // Calculate Total Score
  scoringDetails.totalScore = scoringDetails.qsoScore + scoringDetails.totalBonusPoints;

  // Format parks lists for display
  scoringDetails.parksWorkedList = Array.from(scoringDetails.uniqueParksWorked);
  scoringDetails.parksActivatedList = Array.from(scoringDetails.uniqueParksActivated);

  // Create human-readable summary
  scoringDetails.summary = {
    totalScore: scoringDetails.totalScore,
    operatorClass: scoringDetails.operatorClass,
    validQsos: {
      cw: scoringDetails.cwQsos,
      phone: scoringDetails.phoneQsos,
      digital: scoringDetails.digitalQsos,
      total: scoringDetails.totalValidQsos
    },
    powerClass: {
      class: scoringDetails.powerClass,
      multiplier: scoringDetails.powerMultiplier
    },
    parks: {
      worked: {
        count: scoringDetails.parksWorkedMultiplier,
        list: scoringDetails.parksWorkedList
      },
      activated: isActivator ? {
        count: scoringDetails.parksActivatedMultiplier,
        list: scoringDetails.parksActivatedList
      } : null
    },
    bonuses: {
      k5lrk: scoringDetails.k5lrkBonus ? 5 : 0,
      workedActivator3Parks: scoringDetails.hunterMultiParkBonus ? 50 : 0,
      activated3Parks: scoringDetails.activatorMultiParkBonus ? 50 : 0,
      photoReport: scoringDetails.photoReportBonus ? 50 : 0,
      total: scoringDetails.totalBonusPoints,
      details: {
        workedActivator3Parks: scoringDetails.hunterBonusActivator || null
      }
    },
    invalidQsos: scoringDetails.invalidQsos.map(q => ({
      timestamp: q.timestamp,
      reason: q.errors.join('; ')
    }))
  };

  return scoringDetails;
}

function storeSubmissionData(formData, overallScore, fileUrls) {
  var timestamp = new Date();

  // First, check if there's an existing submission for this callsign
  var data = logsSheet.getDataRange().getValues();
  var existingRowIndex = -1;
  
  // Start from 1 to skip header row
  for (var i = 1; i < data.length; i++) {
    if (data[i][1] === formData.callsign) { // Column 1 (B) contains callsign
      existingRowIndex = i + 1; // +1 because sheet rows are 1-based
      break;
    }
  }

  // Prepare the row data with the activation report at the very end
  var newRow = [
    timestamp,                             // Log Submission Time (A)
    formData.callsign,                    // Callsign (B)
    formData.email,                       // Email (C)
    formData.clubCallsign,                // Club Callsign (D)
    overallScore.totalScore,              // Total Score (E)
    formData.operatorClass,               // Operator Class (F)
    overallScore.cwQsos,                  // CW QSOs (G)
    overallScore.phoneQsos,               // Phone QSOs (H)
    overallScore.digitalQsos,             // Digital QSOs (I)
    overallScore.totalValidQsos,          // Total Valid QSOs (J)
    overallScore.qsoPoints,               // QSO Points (K)
    overallScore.parksActivatedList.join('\n'), // Parks Activated (list) (L)
    overallScore.parksWorkedList.join('\n'),   // Parks Worked (list) (M)
    formData.powerClass,                  // Power Class (N)
    overallScore.powerMultiplier,         // Power Multiplier (O)
    overallScore.parksWorkedMultiplier,   // Parks Worked Multiplier (P)
    overallScore.parksActivatedMultiplier, // Parks Activated Multiplier (Q)
    overallScore.k5lrkBonus,              // K5LRK Bonus (true/false) (R)
    overallScore.activatorMultiParkBonus || overallScore.hunterMultiParkBonus,  // Multiple Parks Bonus (true/false) (S)
    overallScore.photoReportBonus,         // Photo/Report Bonus (true/false) (T)
    overallScore.totalBonusPoints,        // Total Bonus Points (U)
    invalidQsosDetails,                   // Invalid QSOs (V)
    fileErrorsDetails,                    // File Errors (W)
    "",                                   // File Links (X)
    formData.activationReport || ""       // Activation Report (Y)
  ];

  // Format invalid QSOs details
  var invalidQsosDetails = overallScore.invalidQsos
    .map(qso => {
      var timestamp = qso.timestamp ? new Date(qso.timestamp).toISOString() : new Date().toISOString();
      
      var details = [];
      if (qso.qso.call) details.push(`Call:${qso.qso.call}`);
      if (qso.qso.mode) details.push(`Mode:${qso.qso.mode}`);
      if (qso.qso.band) details.push(`Band:${qso.qso.band}`);
      if (qso.qso.freq) details.push(`${qso.qso.freq}MHz`);
      if (qso.qso.my_sig_info) details.push(`My Park:${qso.qso.my_sig_info}`);
      if (qso.qso.sig_info) details.push(`Their Park:${qso.qso.sig_info}`);
      
      return [
        timestamp,
        details.join(' | '),
        qso.errors.join('; ')
      ].join('\n');
    })
    .join('\n\n');

  newRow[21] = invalidQsosDetails; // Column W (1-based 22)

  // Add file errors to the new row
  var fileErrorsDetails = overallScore.errors
    .map(error => {
      var errorDetails = "File:" + error.fileName + "\n";
      errorDetails += "  " + error.errors.join("\n  ");
      return errorDetails;
    })
    .join("\n\n");

  newRow[22] = fileErrorsDetails; // Column X (1-based 23)

  if (existingRowIndex > 0) {
    // If found, update the existing row
    var range = logsSheet.getRange(existingRowIndex, 1, 1, newRow.length);
    range.setValues([newRow]);

    // Format the invalid QSOs cell
    if (overallScore.invalidQsos.length > 0) {
      var invalidQsosCol = 22; // Column W (1-based)
      var cell = logsSheet.getRange(existingRowIndex, invalidQsosCol);
      cell.setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP)
          .setVerticalAlignment('top')
          .setNumberFormat('@');
    }

    // Format the activation report cell
    if (formData.activationReport) {
      var activationReportCol = 25; // Column Z (1-based)
      var cell = logsSheet.getRange(existingRowIndex, activationReportCol);
      cell.setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP)
          .setVerticalAlignment('top')
          .setNumberFormat('@');
    }

    // Handle the file links in the second-to-last cell
    if (fileUrls && fileUrls.length > 0) {
      var lastCol = 24; // Column Y (1-based)
      var richTextBuilder = SpreadsheetApp.newRichTextValue();
      var fullText = '';
      var runs = [];
      
      fileUrls.forEach((file, index) => {
        if (index > 0) {
          fullText += '\n';
        }
        var startIndex = fullText.length;
        fullText += file.filename;
        var endIndex = fullText.length;
        
        runs.push({
          startIndex: startIndex,
          endIndex: endIndex,
          url: file.fileUrl
        });
      });
      
      richTextBuilder.setText(fullText);
      runs.forEach(run => {
        richTextBuilder.setLinkUrl(run.startIndex, run.endIndex, run.url);
      });
      
      var richText = richTextBuilder.build();
      
      var cell = logsSheet.getRange(existingRowIndex, lastCol);
      cell.setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP);
      cell.setRichTextValue(richText);
    }

    // Set middle alignment for the entire row
    var rowRange = logsSheet.getRange(existingRowIndex, 1, 1, newRow.length);
    rowRange.setVerticalAlignment("middle");

  } else {
    // If not found, append as new row
    logsSheet.appendRow(newRow);

    // Format the invalid QSOs cell
    if (overallScore.invalidQsos.length > 0) {
      var lastRow = logsSheet.getLastRow();
      var invalidQsosCol = 22; // Column W (1-based)
      var cell = logsSheet.getRange(lastRow, invalidQsosCol);
      cell.setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP)
          .setVerticalAlignment('top')
          .setNumberFormat('@');
    }

    // Format the activation report cell
    if (formData.activationReport) {
      var lastRow = logsSheet.getLastRow();
      var activationReportCol = 25; // Column Z (1-based)
      var cell = logsSheet.getRange(lastRow, activationReportCol);
      cell.setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP)
          .setVerticalAlignment('top')
          .setNumberFormat('@');
    }

    // Handle the file links in the second-to-last cell
    if (fileUrls && fileUrls.length > 0) {
      var lastRow = logsSheet.getLastRow();
      var lastCol = 24; // Column Y (1-based)
      
      var richTextBuilder = SpreadsheetApp.newRichTextValue();
      var fullText = '';
      var runs = [];
      
      fileUrls.forEach((file, index) => {
        if (index > 0) {
          fullText += '\n';
        }
        var startIndex = fullText.length;
        fullText += file.filename;
        var endIndex = fullText.length;
        
        runs.push({
          startIndex: startIndex,
          endIndex: endIndex,
          url: file.fileUrl
        });
      });
      
      richTextBuilder.setText(fullText);
      runs.forEach(run => {
        richTextBuilder.setLinkUrl(run.startIndex, run.endIndex, run.url);
      });
      
      var richText = richTextBuilder.build();
      
      var cell = logsSheet.getRange(lastRow, lastCol);
      cell.setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP);
      cell.setRichTextValue(richText);
    }

    // Set middle alignment for the entire row
    var lastRow = logsSheet.getLastRow();
    var rowRange = logsSheet.getRange(lastRow, 1, 1, newRow.length);
    rowRange.setVerticalAlignment("middle");
  }
}

// Includes HTML content from other files into the main HTML file
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}