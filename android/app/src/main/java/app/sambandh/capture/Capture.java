package app.sambandh.capture;

/** One thing taken down from the home screen: a name, and a phone and an about line if given. */
final class Capture {
    /** Becomes the contact's id, so the web app cannot add it twice. */
    final String id;
    /** The account that was active on the phone when it was saved (SPEC §1.9). */
    final String accountId;
    final String name;
    final String phone;
    final String about;

    Capture(String id, String accountId, String name, String phone, String about) {
        this.id = id;
        this.accountId = accountId;
        this.name = name;
        this.phone = phone;
        this.about = about;
    }
}
