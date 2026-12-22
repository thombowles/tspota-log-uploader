// Points at one problem in a form: the message goes right under the field it is
// about and the field gets the focus, so on a phone both are on screen.

export function fieldError(field, text) {
  clearFieldError(field.form);
  const id = `${field.id || field.name || "field"}-error`;
  const note = document.createElement("span");
  note.id = id;
  note.className = "field-error";
  note.textContent = text;
  // Under a group for checkboxes, radio buttons and file pickers; else under the field.
  const group = field.matches("[type=checkbox], [type=radio], button") && field.closest("fieldset");
  if (group) group.append(note);
  else (field.closest("label") || field).after(note);
  if (field.matches("input, select, textarea")) field.setAttribute("aria-invalid", "true");
  const described = field.getAttribute("aria-describedby");
  field.dataset.describedby = described ?? "";
  field.setAttribute("aria-describedby", described ? `${id} ${described}` : id);
  field.focus();
  // Focusing does not always bring the message with it.
  note.scrollIntoView({ block: "nearest" });
}

export function clearFieldError(form) {
  form.querySelector(".field-error")?.remove();
  for (const field of form.querySelectorAll("[data-describedby]")) {
    if (field.dataset.describedby) field.setAttribute("aria-describedby", field.dataset.describedby);
    else field.removeAttribute("aria-describedby");
    delete field.dataset.describedby;
    field.removeAttribute("aria-invalid");
  }
}
