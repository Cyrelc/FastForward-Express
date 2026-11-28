<?php

namespace Tests\Feature;

use App\Http\Middleware\VerifyCsrfToken;
use App\Http\Repos\AccountRepo;
use App\Http\Repos\SearchRepo;
use App\Models\Address;
use App\Models\Contact;
use App\Models\EmailAddress;
use App\Models\Employee;
use App\Models\User;
use DB;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Spatie\Permission\Models\Permission;
use Tests\TestCase;

/**
 * Pins the account-scoping fixes: telling account users from employees correctly, and restricting an account
 * user's data to their accounts even when they have none left (it used to fall back to showing every account).
 */
class AccountScopingTest extends TestCase {
    use RefreshDatabase;

    // See ZoneSaveTest: APP_URL carries a /app path, so absolute URLs are used to hit the real routes
    private const HOST = 'http://localhost';

    protected function setUp(): void {
        parent::setUp();
        $this->withoutMiddleware(VerifyCsrfToken::class);
    }

    public function test_is_account_user_distinguishes_account_users_from_everyone_else() {
        [$accountUser] = $this->makeAccountUser($this->makeAccount('Customer'));
        $plainUser = User::factory()->create();

        $this->assertTrue($accountUser->isAccountUser());
        // An empty accountUsers collection is truthy, which is what the old checks relied on
        $this->assertFalse($plainUser->isAccountUser());
    }

    public function test_display_name_falls_back_to_email_for_a_user_with_no_employee_or_account() {
        $user = User::factory()->create();

        $this->assertSame($user->email, $user->displayName());
    }

    public function test_scoped_account_ids_are_null_for_staff_and_an_array_for_account_users() {
        $accountId = $this->makeAccount('Customer');
        [$accountUser] = $this->makeAccountUser($accountId);
        $staff = User::factory()->create();

        $repo = new AccountRepo();
        $this->assertNull($repo->GetScopedAccountIds($staff));
        $this->assertSame([$accountId], $repo->GetScopedAccountIds($accountUser));
    }

    public function test_account_user_of_a_deactivated_account_is_scoped_to_nothing() {
        $accountId = $this->makeAccount('Customer');
        [$accountUser] = $this->makeAccountUser($accountId);
        DB::table('accounts')->where('account_id', $accountId)->update(['active' => false]);

        // An empty array, not null: callers must still filter, so this user matches nothing
        $this->assertSame([], (new AccountRepo())->GetScopedAccountIds($accountUser));
    }

    /** The OR used to escape the active filter, so an inactive own account came back whenever children were included */
    public function test_inactive_own_account_is_excluded_when_children_are_included() {
        $parentId = $this->makeAccount('Parent');
        $childId = $this->makeAccount('Child', ['parent_account_id' => $parentId]);
        [$accountUser] = $this->makeAccountUser($parentId);
        DB::table('accounts')->where('account_id', $parentId)->update(['active' => false]);

        $this->assertSame([$childId], (new AccountRepo())->GetMyAccountIds($accountUser, true));
    }

    public function test_search_never_shows_another_customers_account_to_a_deactivated_account_user() {
        $myAccountId = $this->makeAccount('Mine');
        $otherAccountId = $this->makeAccount('Other');
        $otherAccountNumber = DB::table('accounts')->where('account_id', $otherAccountId)->value('account_number');
        [$accountUser] = $this->makeAccountUser($myAccountId);
        DB::table('accounts')->where('account_id', $myAccountId)->update(['active' => false]);

        $this->actingAs($accountUser);

        $this->assertSame([], (new SearchRepo())->AccountSearch($otherAccountNumber));
    }

    public function test_search_still_finds_any_account_for_staff() {
        $accountId = $this->makeAccount('Customer');
        $accountNumber = DB::table('accounts')->where('account_id', $accountId)->value('account_number');

        Permission::findOrCreate('accounts.view.*.*', 'web');
        $staff = $this->makeEmployeeUser();
        $staff->givePermissionTo('accounts.view.*.*');

        $this->actingAs($staff);

        $this->assertContains($accountId, array_column((new SearchRepo())->AccountSearch($accountNumber), 'object_id'));
    }

    /** Validation used to run only for users who could edit basic fields, so invoicing-only editors saved anything */
    public function test_invoicing_only_editor_is_validated() {
        $accountId = $this->makeAccount('Customer');
        [$accountUser] = $this->makeAccountUser($accountId, 'accounts.edit.invoicing.my');

        $this->actingAs($accountUser)
            ->postJson(self::HOST . '/accounts', [
                'account_id' => $accountId,
                'invoice_interval' => 'not-a-real-interval',
                'invoice_sort_order' => [],
            ])->assertStatus(422)
            ->assertJsonValidationErrors('invoice_interval');
    }

    /** Validation must not demand basic-section fields (name, addresses) that an invoicing-only editor can't send */
    public function test_invoicing_only_editor_can_save_without_basic_fields_and_keeps_addresses() {
        $billingAddress = Address::factory()->create();
        $accountId = $this->makeAccount('Customer', ['billing_address_id' => $billingAddress->address_id]);
        $before = DB::table('accounts')->where('account_id', $accountId)->first();
        [$accountUser] = $this->makeAccountUser($accountId, 'accounts.edit.invoicing.my');

        $this->actingAs($accountUser)
            ->postJson(self::HOST . '/accounts', [
                'account_id' => $accountId,
                'invoice_interval' => 'monthly',
                'invoice_comment' => 'Updated comment',
                'invoice_sort_order' => [],
            ])->assertOk();

        $after = DB::table('accounts')->where('account_id', $accountId)->first();
        $this->assertSame('Updated comment', $after->invoice_comment);
        $this->assertSame($before->name, $after->name);
        $this->assertSame($before->shipping_address_id, $after->shipping_address_id);
        $this->assertSame($before->billing_address_id, $after->billing_address_id);
        $this->assertDatabaseHas('addresses', ['address_id' => $billingAddress->address_id]);
    }

    private function makeAccount($name, $overrides = []) {
        $address = Address::factory()->create();

        return DB::table('accounts')->insertGetId(array_merge([
            'account_number' => uniqid('T'),
            'invoice_interval' => 'monthly',
            'invoice_sort_order' => '[]',
            'name' => $name . ' ' . uniqid(),
            'shipping_address_id' => $address->address_id,
            'start_date' => now()->toDateString(),
        ], $overrides), 'account_id');
    }

    /** A user who is an account user of $accountId, with a contact whose primary email is the user's email */
    private function makeAccountUser($accountId, $permission = null) {
        $user = User::factory()->create();
        $contact = Contact::factory()->create();
        EmailAddress::factory()->create(['contact_id' => $contact->contact_id, 'email' => $user->email, 'is_primary' => true]);
        DB::table('account_users')->insert([
            'account_id' => $accountId, 'contact_id' => $contact->contact_id, 'user_id' => $user->id, 'is_primary' => true
        ]);

        if($permission) {
            Permission::findOrCreate($permission, 'web');
            $user->givePermissionTo($permission);
        }

        return [$user->fresh(), $contact->contact_id];
    }

    private function makeEmployeeUser() {
        $user = User::factory()->create();
        Employee::factory()->create(['user_id' => $user->id]);

        return $user->fresh();
    }
}
