package app.sambandh.contacts;

import android.Manifest;
import android.database.Cursor;
import android.provider.ContactsContract;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The phone's own address book (SPEC §5.1 "Add from phone", §5.2 the read-only personal layer).
 * Nothing is read until the user allows it, and `READ_CONTACTS` is asked for by
 * `requestPermission` alone, which the web side calls only when an import is started. Contacts
 * stay on the phone: they are handed to the web layer, never written to the local database and
 * never uploaded unless the user imports them.
 */
@CapacitorPlugin(
    name = "SambandhContacts",
    permissions = { @Permission(strings = { Manifest.permission.READ_CONTACTS }, alias = DeviceContactsPlugin.CONTACTS) }
)
public class DeviceContactsPlugin extends Plugin {
    static final String CONTACTS = "contacts";

    private static final String[] PROJECTION = {
        ContactsContract.Data.CONTACT_ID,
        ContactsContract.Data.DISPLAY_NAME_PRIMARY,
        ContactsContract.Data.MIMETYPE,
        ContactsContract.Data.DATA1
    };

    private static final String PHONE = ContactsContract.CommonDataKinds.Phone.CONTENT_ITEM_TYPE;
    private static final String EMAIL = ContactsContract.CommonDataKinds.Email.CONTENT_ITEM_TYPE;
    private static final String POSTAL = ContactsContract.CommonDataKinds.StructuredPostal.CONTENT_ITEM_TYPE;

    @PluginMethod
    public void checkPermission(PluginCall call) {
        call.resolve(state());
    }

    @PluginMethod
    public void requestPermission(PluginCall call) {
        if (getPermissionState(CONTACTS) == PermissionState.GRANTED) call.resolve(state());
        else requestPermissionForAlias(CONTACTS, call, "permissionAnswered");
    }

    @PermissionCallback
    private void permissionAnswered(PluginCall call) {
        call.resolve(state());
    }

    @PluginMethod
    public void read(PluginCall call) {
        if (getPermissionState(CONTACTS) != PermissionState.GRANTED) {
            call.reject("Permission to read contacts was not granted", "denied");
            return;
        }
        try {
            JSObject result = new JSObject();
            result.put("contacts", readContacts());
            call.resolve(result);
        } catch (Throwable t) {
            String message = t.getMessage();
            call.reject(message == null || message.isEmpty() ? t.getClass().getSimpleName() : message);
        }
    }

    private JSObject state() {
        JSObject result = new JSObject();
        result.put(CONTACTS, getPermissionState(CONTACTS).toString());
        return result;
    }

    /**
     * One pass over the contacts data rows, grouped by contact. A contact with no number, email
     * or address is left out: there would be nothing to import and nothing to hint with.
     */
    private JSArray readContacts() {
        Map<String, Entry> found = new LinkedHashMap<>();
        String selection = ContactsContract.Data.MIMETYPE + " IN (?,?,?)";
        String[] args = { PHONE, EMAIL, POSTAL };
        String order = ContactsContract.Data.DISPLAY_NAME_PRIMARY + " COLLATE NOCASE ASC";
        try (
            Cursor cursor = getContext().getContentResolver().query(ContactsContract.Data.CONTENT_URI, PROJECTION, selection, args, order)
        ) {
            if (cursor == null) return new JSArray();
            int idColumn = cursor.getColumnIndexOrThrow(ContactsContract.Data.CONTACT_ID);
            int nameColumn = cursor.getColumnIndexOrThrow(ContactsContract.Data.DISPLAY_NAME_PRIMARY);
            int typeColumn = cursor.getColumnIndexOrThrow(ContactsContract.Data.MIMETYPE);
            int valueColumn = cursor.getColumnIndexOrThrow(ContactsContract.Data.DATA1);
            while (cursor.moveToNext()) {
                String id = cursor.getString(idColumn);
                String value = cursor.getString(valueColumn);
                if (id == null || value == null || value.trim().isEmpty()) continue;
                Entry entry = found.get(id);
                if (entry == null) {
                    entry = new Entry(id, cursor.getString(nameColumn));
                    found.put(id, entry);
                }
                String type = cursor.getString(typeColumn);
                if (PHONE.equals(type)) add(entry.phones, value);
                else if (EMAIL.equals(type)) add(entry.emails, value);
                else if (POSTAL.equals(type)) add(entry.addresses, value);
            }
        }
        JSArray contacts = new JSArray();
        for (Entry entry : found.values()) contacts.put(entry.toJson());
        return contacts;
    }

    private static void add(List<String> values, String value) {
        String trimmed = value.trim();
        if (!trimmed.isEmpty() && !values.contains(trimmed)) values.add(trimmed);
    }

    private static final class Entry {
        final String id;
        final String name;
        final List<String> phones = new ArrayList<>();
        final List<String> emails = new ArrayList<>();
        final List<String> addresses = new ArrayList<>();

        Entry(String id, String name) {
            this.id = id;
            this.name = name == null ? "" : name;
        }

        JSObject toJson() {
            JSObject contact = new JSObject();
            contact.put("id", id);
            contact.put("name", name);
            contact.put("phones", new JSArray(phones));
            contact.put("emails", new JSArray(emails));
            contact.put("addresses", new JSArray(addresses));
            return contact;
        }
    }
}
